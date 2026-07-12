import "server-only";
import path from "node:path";
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { xzDaily } from "@/lib/db/schema";
import { chat } from "@/lib/ai/client";
import type { AiFn } from "@/lib/mp/article-content";
import { listMaterials } from "@/lib/video/materials";
import { createMptClient, type MptClient } from "@/lib/video/mpt-client";
import { prependCover } from "@/lib/video/cover";
import { xzDailyBoard } from "./attributes";
import { buildXzScript, buildXzScriptPrompt } from "./script";
import { renderXzBoardCover } from "./cover-image";
import { notifyXzAssets } from "./notify";

/**
 * 星座榜视频编排（spec 2026-07-11-xz-daily §5）
 *
 * 骨架照抄 lib/video/generate.ts（各线复制实现、独立演化、勿抽公共模块），差异点：
 * - 数据源无文章依赖：榜单/口播稿本函数自产并 upsert xz_daily（MPT 失败也保留 script，发布线可用）；
 * - 封面卡本次生成落 data/mp/{date}-xz.png 后烧首帧；
 * - 素材只取 xingzuo-* 前缀（与日运 guofeng 素材同目录混放，靠命名约定分线）；
 * - TTS 走 volcano 音色（MPT 侧 bind-mount 补丁支持，Task 4）+ 主题 BGM 按日轮换。
 * MPT_API_BASE_URL 未配置 = 功能整体关闭；幂等：video_path 非空且非 force → 短路。
 * in-flight 守卫独立于日运线（xzInFlight），两线 cron 错峰但 admin 手动触发可能重叠。
 * 收尾推送语义同日运线：真正尝试过（attempted）才推送，无论成败。
 */

export interface XzGenerateOpts {
  force?: boolean;
  ai?: AiFn;
  mpt?: MptClient;
  materials?: () => Promise<string[]>;
  /** 测试注入推送；生产缺省 notifyXzAssets（xz 专属钉钉素材消息，吞一切错误） */
  notify?: (date: string) => Promise<void>;
  /** 测试注入封面片头合成；生产缺省 prependCover */
  prependCover?: typeof prependCover;
}

/** volcano: 前缀是 MPT volcano-TTS 补丁的路由约定（Task 4）；env 可换音色 */
const DEFAULT_XZ_VOICE = "volcano:zh_male_wennuanahu_uranus_bigtts";

const BGM_FILES = ["star-01.mp3", "star-02.mp3", "star-03.mp3"];

/** BGM 按日期确定性轮换（重跑同日结果一致，便于 force 重生成对账） */
export function pickBgm(date: string): string {
  const d = Math.floor(Date.parse(`${date}T12:00:00+08:00`) / 86_400_000);
  // 导出函数可能被后续任务绕开 xzDailyBoard 校验直接调：NaN % n 得 NaN → undefined 下标拼出坏路径，必须快速失败
  if (!Number.isFinite(d)) throw new Error(`invalid date: ${date}`);
  // 必须在 MPT bgm 白名单目录 resource/songs 内（目录外上游静默丢 BGM，见 mpt-client MptSubmitOpts 注释）
  return `/MoneyPrinterTurbo/resource/songs/xingzuo/${BGM_FILES[d % BGM_FILES.length]}`;
}

let xzInFlight = false;

/** regenerate route 409 判定用 */
export function isXzVideoInFlight(): boolean {
  return xzInFlight;
}

export async function generateXzVideo(date: string, opts: XzGenerateOpts = {}): Promise<{ created: boolean }> {
  const baseUrl = process.env.MPT_API_BASE_URL ?? "";
  if (!baseUrl && !opts.mpt) {
    console.info(`[xz-video] MPT_API_BASE_URL 未配置，视频功能关闭 date=${date}`);
    return { created: false };
  }
  if (xzInFlight) {
    console.warn(`[xz-video] 已有生成任务进行中，跳过 date=${date}`);
    return { created: false };
  }
  const t0 = Date.now();
  const notify = opts.notify ?? notifyXzAssets;
  // 下载先落 tmp 再 rename，保证正式路径要么是完整旧片要么是完整新片（force 重生成防半途损坏）
  const rel = `data/videos/${date}-xz.mp4`;
  const abs = path.join(process.cwd(), rel);
  const tmp = `${abs}.tmp`;
  let attempted = false;

  // xzInFlight=true 紧贴 try：置位与 finally 复位之间不夹任何可能抛错的语句
  xzInFlight = true;
  try {
    const db = getDb();
    const [existing] = db.select({ video_path: xzDaily.video_path })
      .from(xzDaily).where(eq(xzDaily.date, date)).limit(1).all();
    if (existing?.video_path && !opts.force) return { created: false };
    attempted = true;

    const board = xzDailyBoard(date);
    const ai: AiFn = opts.ai ?? (() =>
      chat({ messages: [{ role: "user", content: buildXzScriptPrompt(board) }], stream: false }));
    const { script, degraded } = await buildXzScript(board, ai);
    if (degraded) console.warn(`[xz-video] 口播稿降级 fallback date=${date}`);

    // 视频前先 upsert：MPT 失败也保留榜单+口播稿；set 不含 video_path，force 重生成不清旧片指针
    db.insert(xzDaily).values({
      date, indices_json: JSON.stringify(board), top3: JSON.stringify(board.top3), script, degraded,
    }).onConflictDoUpdate({
      target: xzDaily.date,
      set: { indices_json: JSON.stringify(board), top3: JSON.stringify(board.top3), script, degraded },
    }).run();

    const coverPng = path.join(process.cwd(), `data/mp/${date}-xz.png`);
    await fs.mkdir(path.dirname(coverPng), { recursive: true });
    await fs.writeFile(coverPng, await renderXzBoardCover(board));

    // 与日运 guofeng-* 同目录混放，靠 xingzuo- 前缀分线；空 = 素材没上传，同 listMaterials 空目录语义直接抛。
    // listMaterials 2026-07-12 起默认只收 guofeng-（日运口径），xz 必须显式传前缀；
    // 本地 filter 保留 = 对注入 materials 的第二道防线
    const all = await (opts.materials ?? (() => listMaterials("xingzuo-")))();
    const mats = all.filter((p) => path.basename(p).startsWith("xingzuo-"));
    if (mats.length === 0) throw new Error(`星座素材为空：无 xingzuo-* 文件（共 ${all.length} 个素材）`);
    const mpt = opts.mpt ?? createMptClient(baseUrl);

    const taskId = await mpt.submit(script, `明日星座运势榜 ${date}`, mats, {
      voiceName: process.env.XZ_TTS_VOICE ?? DEFAULT_XZ_VOICE,
      bgmFile: pickBgm(date),
      bgmVolume: 0.25,
    });
    console.info(`[xz-video] submitted date=${date} taskId=${taskId}`);
    await mpt.poll(taskId);

    await fs.mkdir(path.dirname(abs), { recursive: true });
    await mpt.download(taskId, tmp);

    // 榜单封面卡烧进首帧（快手/视频号取首帧当封面）。
    // prependCover 契约永不 throw；.catch 防注入函数违约——封面失败只回落原片，不毁生成。
    const covered = `${abs}.cover.tmp`;
    const hasCover = await (opts.prependCover ?? prependCover)({
      videoPath: tmp, coverPath: coverPng, outPath: covered,
    }).catch((e) => { console.error(`[xz-video] prependCover 违约抛错 date=${date}`, e); return false; });
    if (hasCover) {
      await fs.rename(covered, abs); // 同目录 rename 原子，失败不碰正式路径
      await fs.rm(tmp, { force: true }).catch(() => {});
    } else {
      await fs.rename(tmp, abs);
    }

    db.update(xzDaily).set({ video_path: rel }).where(eq(xzDaily.date, date)).run();
    console.info(`[xz-video] done date=${date} ms=${Date.now() - t0}`);
    return { created: true };
  } catch (e) {
    console.error(`[xz-video] 生成失败 date=${date} ms=${Date.now() - t0}`, e);
    await fs.rm(tmp, { force: true }).catch(() => {}); // 清理半截 tmp 残留
    await fs.rm(`${abs}.cover.tmp`, { force: true }).catch(() => {});
    return { created: false };
  } finally {
    xzInFlight = false;
    // finally 内 await notify 语义同日运线：cron 落账含推送延迟可接受
    if (attempted) {
      try {
        await notify(date);
      } catch (e) {
        console.error(`[xz-video] 推送异常 date=${date}`, e);
      }
    }
  }
}
