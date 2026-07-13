import "server-only";
import path from "node:path";
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { xzReactDaily } from "@/lib/db/schema";
import { chat } from "@/lib/ai/client";
import type { AiFn } from "@/lib/mp/article-content";
import { listMaterials } from "@/lib/video/materials";
import { renderVideo, isRenderConfigured, type RenderFn } from "@/lib/video/render";
import { bgmDir } from "@/lib/video/render/bgm";
import { prependCover } from "@/lib/video/cover";
import { pickReactTopic } from "./react-topics";
import { buildReactScript, buildReactScriptPrompt } from "./react-script";
import { renderReactCover } from "./react-cover-image";
import { notifyReactAssets } from "./react-notify";

/**
 * 星座反应梗视频编排（星座第二条视频线，2026-07-14；每天两条星座视频之二）
 *
 * 骨架照抄 lib/xz/generate.ts（各线复制实现、独立演化、勿抽公共模块），差异点：
 * - 数据源 = pickReactTopic 确定性选题（种子命名空间 xzreact: 与运势榜隔离）；账本表 xz_react_daily；
 * - 产物后缀 -xzreact（视频 data/videos/{date}-xzreact.mp4、封面 data/mp/{date}-xzreact.png）；
 * - 素材与运势榜共用 xingzuo-* 前缀，但 render seed 加 #react 后缀——同日两条视频素材洗牌不同；
 * - BGM 同三首星空曲但轮换错位 +1：同日两条视频不同曲；
 * - 音色小何（搞笑女声）。
 * VOLCANO_TTS_APPID/TOKEN 未配置 = 功能整体关闭；幂等：video_path 非空且非 force → 短路。
 * in-flight 守卫独立（reactInFlight）；收尾推送语义同各线：真正尝试过（attempted）才推送。
 */

export interface ReactGenerateOpts {
  force?: boolean;
  ai?: AiFn;
  render?: RenderFn;
  materials?: () => Promise<string[]>;
  /** 测试注入推送；生产缺省 notifyReactAssets（吞一切错误） */
  notify?: (date: string) => Promise<void>;
  /** 测试注入封面片头合成；生产缺省 prependCover */
  prependCover?: typeof prependCover;
}

const DEFAULT_REACT_VOICE = "volcano:zh_female_xiaohe_uranus_bigtts";

const BGM_FILES = ["star-01.mp3", "star-02.mp3", "star-03.mp3"];

/** BGM 按日期确定性轮换、相对运势榜错位 +1（同日两条星座视频不同曲）。
 * 文件缺失不致命，renderVideo warn 后无 BGM 出片。 */
export function pickReactBgm(date: string): string {
  const d = Math.floor(Date.parse(`${date}T12:00:00+08:00`) / 86_400_000);
  if (!Number.isFinite(d)) throw new Error(`invalid date: ${date}`);
  return path.join(bgmDir(), "xingzuo", BGM_FILES[(d + 1) % BGM_FILES.length]);
}

let reactInFlight = false;

/** regenerate route 409 判定用 */
export function isReactVideoInFlight(): boolean {
  return reactInFlight;
}

export async function generateReactVideo(date: string, opts: ReactGenerateOpts = {}): Promise<{ created: boolean }> {
  if (!opts.render && !isRenderConfigured()) {
    console.info(`[xz-react-video] VOLCANO_TTS_APPID/TOKEN 未配置，视频功能关闭 date=${date}`);
    return { created: false };
  }
  if (reactInFlight) {
    console.warn(`[xz-react-video] 已有生成任务进行中，跳过 date=${date}`);
    return { created: false };
  }
  const t0 = Date.now();
  const notify = opts.notify ?? notifyReactAssets;
  // 合成先落 tmp 再 rename，保证正式路径要么是完整旧片要么是完整新片（force 重生成防半途损坏）
  const rel = `data/videos/${date}-xzreact.mp4`;
  const abs = path.join(process.cwd(), rel);
  const tmp = `${abs}.tmp`;
  let attempted = false;

  // reactInFlight=true 紧贴 try：置位与 finally 复位之间不夹任何可能抛错的语句
  reactInFlight = true;
  try {
    const db = getDb();
    const [existing] = db.select({ video_path: xzReactDaily.video_path })
      .from(xzReactDaily).where(eq(xzReactDaily.date, date)).limit(1).all();
    if (existing?.video_path && !opts.force) return { created: false };
    attempted = true;

    const { topic } = pickReactTopic(date);
    const ai: AiFn = opts.ai ?? (() =>
      chat({ messages: [{ role: "user", content: buildReactScriptPrompt(topic) }], stream: false }));
    const { script, degraded } = await buildReactScript(topic, ai);
    if (degraded) console.warn(`[xz-react-video] 口播稿降级 fallback date=${date}`);

    // 视频前先 upsert：合成失败也保留选题+口播稿；set 不含 video_path，force 重生成不清旧片指针
    db.insert(xzReactDaily).values({ date, topic, script, degraded }).onConflictDoUpdate({
      target: xzReactDaily.date, set: { topic, script, degraded },
    }).run();

    const coverPng = path.join(process.cwd(), `data/mp/${date}-xzreact.png`);
    await fs.mkdir(path.dirname(coverPng), { recursive: true });
    await fs.writeFile(coverPng, await renderReactCover({ date, topic }));

    // 素材与运势榜共用 xingzuo-* 前缀（本地 filter = 对注入 materials 的第二道防线）
    const all = await (opts.materials ?? (() => listMaterials("xingzuo-")))();
    const mats = all.filter((p) => path.basename(p).startsWith("xingzuo-"));
    if (mats.length === 0) throw new Error(`星座素材为空：无 xingzuo-* 文件（共 ${all.length} 个素材）`);

    await fs.mkdir(path.dirname(abs), { recursive: true });
    await (opts.render ?? renderVideo)({
      script,
      materials: mats,
      outPath: tmp,
      // seed 加 #react：同日运势榜/反应梗两条视频素材洗牌不同，观感不撞
      seed: `${date}#react`,
      voice: process.env.XZ_REACT_TTS_VOICE ?? DEFAULT_REACT_VOICE,
      bgmPath: pickReactBgm(date),
      bgmVolume: 0.25,
    });

    // 反应梗封面卡烧进首帧（快手/视频号取首帧当封面）。
    // prependCover 契约永不 throw；.catch 防注入函数违约——封面失败只回落原片，不毁生成。
    const covered = `${abs}.cover.tmp`;
    const hasCover = await (opts.prependCover ?? prependCover)({
      videoPath: tmp, coverPath: coverPng, outPath: covered,
    }).catch((e) => { console.error(`[xz-react-video] prependCover 违约抛错 date=${date}`, e); return false; });
    if (hasCover) {
      await fs.rename(covered, abs); // 同目录 rename 原子，失败不碰正式路径
      await fs.rm(tmp, { force: true }).catch(() => {});
    } else {
      await fs.rename(tmp, abs);
    }

    db.update(xzReactDaily).set({ video_path: rel }).where(eq(xzReactDaily.date, date)).run();
    console.info(`[xz-react-video] done date=${date} ms=${Date.now() - t0}`);
    return { created: true };
  } catch (e) {
    console.error(`[xz-react-video] 生成失败 date=${date} ms=${Date.now() - t0}`, e);
    await fs.rm(tmp, { force: true }).catch(() => {}); // 清理半截 tmp 残留
    await fs.rm(`${abs}.cover.tmp`, { force: true }).catch(() => {});
    return { created: false };
  } finally {
    reactInFlight = false;
    // finally 内 await notify 语义同各线：cron 落账含推送延迟可接受
    if (attempted) {
      try {
        await notify(date);
      } catch (e) {
        console.error(`[xz-react-video] 推送异常 date=${date}`, e);
      }
    }
  }
}
