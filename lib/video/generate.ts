import "server-only";
import path from "node:path";
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { chat } from "@/lib/ai/client";
import { getDayPillar } from "@/lib/bazi/today";
import { computeAttributes } from "@/lib/fortune/attributes";
import { getLunarToday } from "@/lib/util/lunar-date";
import { ensureTodayArticle } from "@/lib/mp/generate";
import type { AiFn } from "@/lib/mp/article-content";
import { notifyDailyAssets } from "@/lib/notify/daily-assets";
import { buildVideoScript, buildScriptPrompt, type VideoScriptInput } from "./script";
import { listMaterials } from "./materials";
import { renderVideo, isRenderConfigured, type RenderFn } from "./render";
import { pickDailyBgm } from "./render/bgm";
import { prependCover } from "./cover";

/**
 * 日运视频编排（spec daily-video-p2 §4.4；2026-07-13 去 MPT 化：
 * 接口方式改为主应用内原生合成 lib/video/render/）
 *
 * 视频线是文章线的下游附属：cron 08:30 调用，任何环节失败都不外抛，
 * 不污染 mp_articles 的文章字段（video_path 留空即可，文章照常可用）。
 * VOLCANO_TTS_APPID/TOKEN 未配置（本地 dev/测试天然如此）= 功能整体关闭，静默跳过。
 * 幂等：video_path 已非空且非 force → 短路。
 * in-flight 标记防并发：cron 与 admin regenerate 同受控，同进程内只允许一个生成任务在跑。
 * 收尾推送：真正尝试过生成（attempted=true）才推送一次，无论成败；
 * 功能关闭 / in-flight 跳过 / 幂等短路三种情形不算“尝试过”，不推送。
 */

export interface VideoGenerateOpts {
  force?: boolean;
  ai?: AiFn;
  render?: RenderFn;
  materials?: () => Promise<string[]>;
  notify?: (date: string) => Promise<void>;
  /** 测试注入文章补跑；生产缺省 ensureTodayArticle */
  ensureArticle?: (opts?: { date?: string }) => Promise<void>;
  /** 测试注入封面片头合成；生产缺省 prependCover */
  prependCover?: typeof prependCover;
}

let inFlight = false;

/** regenerate route 409 判定用 */
export function isVideoInFlight(): boolean {
  return inFlight;
}

export async function generateDailyVideo(date: string, opts: VideoGenerateOpts = {}): Promise<{ created: boolean }> {
  if (!opts.render && !isRenderConfigured()) {
    console.info(`[mp-video] VOLCANO_TTS_APPID/TOKEN 未配置，视频功能关闭 date=${date}`);
    return { created: false };
  }
  if (inFlight) {
    console.warn(`[mp-video] 已有生成任务进行中，跳过 date=${date}`);
    return { created: false };
  }
  const t0 = Date.now();
  const notify = opts.notify ?? notifyDailyAssets;
  // 合成先落 tmp 再 rename，保证正式路径要么是完整旧片要么是完整新片（force 重生成防半途损坏）
  const rel = `data/videos/${date}.mp4`;
  const abs = path.join(process.cwd(), rel);
  const tmp = `${abs}.tmp`;
  let attempted = false;

  // inFlight=true 紧贴 try：置位与 finally 复位之间不夹任何可能抛错的语句
  inFlight = true;
  try {
    const db = getDb();
    const [existing] = db.select({ video_path: mpArticles.video_path })
      .from(mpArticles).where(eq(mpArticles.date, date)).limit(1).all();
    if (existing?.video_path && !opts.force) return { created: false };
    attempted = true;

    // 文章兜底（08:00 失败时 08:30 再给一次机会）；仍缺失则放弃，推送带失败态
    await (opts.ensureArticle ?? ensureTodayArticle)({ date });
    const [row] = db.select().from(mpArticles).where(eq(mpArticles.date, date)).limit(1).all();
    if (!row) {
      console.error(`[mp-video] 文章行缺失，放弃 date=${date}`);
      return { created: false };
    }

    const day = getDayPillar(new Date(`${date}T12:00:00+08:00`));
    const ganzhi = `${day.gan}${day.zhi}`;
    const input: VideoScriptInput = {
      date, ganzhi,
      lunarMonthDay: getLunarToday(new Date(`${date}T12:00:00+08:00`)).lunarMonthDay,
      aiText: row.ai_text,
      attributes: computeAttributes(day),
    };
    const ai: AiFn = opts.ai ?? (() =>
      chat({ messages: [{ role: "user", content: buildScriptPrompt(input) }], stream: false }));
    const { script, degraded } = await buildVideoScript(input, ai);
    if (degraded) console.warn(`[mp-video] 口播稿降级 fallback date=${date}`);

    const materials = await (opts.materials ?? listMaterials)();

    await fs.mkdir(path.dirname(abs), { recursive: true });
    // 2026-07-14 日运改云舟（老成磁性男声，与运势榜温暖阿虎/反应梗小何三线区分）；
    // TTS 失败即整体失败（去 MPT 后无 edge 回落）
    await (opts.render ?? renderVideo)({
      script,
      materials,
      outPath: tmp,
      seed: date,
      voice: process.env.DAILY_TTS_VOICE ?? "volcano:zh_male_m191_uranus_bigtts",
      // MPT 时代日运用其内置曲库随机；原生管线从 BGM_DIR/daily 取，目录空 = 无 BGM 出片
      bgmPath: await pickDailyBgm(date),
      bgmVolume: 0.2,
    });

    // 封面片头（2026-07-10）：卡片图（干支+幸运项速览）烧进首帧，快手/视频号取首帧当封面。
    // 用户 2026-07-10 定：封面用卡片图，不用小红书封面图（-xhs.png）。
    // 2026-07-12 起优先无二维码版（-videocover.png）：二维码=平台导流特征疑致限流；
    // 历史日期无此文件时回落带码 {date}.png（重发旧片兼容）。
    // prependCover 契约永不 throw；.catch 防注入函数违约——封面失败只回落原片，不毁生成。
    const noQrPng = path.join(process.cwd(), `data/mp/${date}-videocover.png`);
    const coverPng = await fs.access(noQrPng).then(() => noQrPng, () => path.join(process.cwd(), `data/mp/${date}.png`));
    const covered = `${abs}.cover.tmp`;
    const hasCover = await (opts.prependCover ?? prependCover)({
      videoPath: tmp, coverPath: coverPng, outPath: covered,
    }).catch((e) => { console.error(`[mp-video] prependCover 违约抛错 date=${date}`, e); return false; });
    if (hasCover) {
      await fs.rename(covered, abs); // 同目录 rename 原子，失败不碰正式路径
      await fs.rm(tmp, { force: true }).catch(() => {});
    } else {
      await fs.rename(tmp, abs);
    }

    db.update(mpArticles).set({ video_path: rel }).where(eq(mpArticles.date, date)).run();
    console.info(`[mp-video] done date=${date} ms=${Date.now() - t0}`);
    return { created: true };
  } catch (e) {
    console.error(`[mp-video] 生成失败 date=${date} ms=${Date.now() - t0}`, e);
    await fs.rm(tmp, { force: true }).catch(() => {}); // 清理半截 tmp 残留
    await fs.rm(`${abs}.cover.tmp`, { force: true }).catch(() => {});
    return { created: false };
  } finally {
    inFlight = false;
    // finally 内 await notify 是有意为之：cron 落账耗时含推送延迟可接受；
    // admin regenerate route 以 fire-and-forget 调用本函数整体，无 HTTP 超时风险。
    if (attempted) {
      try {
        await notify(date);
      } catch (e) {
        console.error(`[mp-video] 推送异常 date=${date}`, e);
      }
    }
  }
}
