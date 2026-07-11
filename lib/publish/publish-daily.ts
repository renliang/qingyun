import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles, mpPublishes } from "@/lib/db/schema";
import {
  COOKIE_EXPIRED_DETAIL,
  notifyPublishResult,
  type PublishResultLine,
} from "@/lib/notify/publish-result";
import { getDayPillar } from "@/lib/bazi/today";
import { parseXhsPlainText } from "@/lib/mp/xhs-content";
import { buildVideoMeta } from "./video-meta";
import { CHANNEL_ACCOUNT_TYPE, createSauClient, type Channel, type SauClient } from "./sau-client";

/**
 * 日运视频分发编排（spec auto-publish §4）
 *
 * 分发是视频线的下游附属：永不外抛、单平台失败不传染、结果全进钉钉。
 * SAU_API_BASE_URL 未配置 = 整体关闭（本地 dev 天然跳过）。
 * 幂等只认 ok（failed/skipped 每次重试都重新尝试）；force 无视 ok 重发。
 * 幂等短路的平台不进 results：全 ok 重跑 → results 空 → 不推送，
 * 避免 cron 重启补跑发重复消息。
 * 图文渠道（xiaohongshu_note）不依赖视频存在；视频渠道在 video_path 空时静默跳过。
 */

/** 发布顺序固定：视频号 → 小红书视频 → 小红书图文 → 抖音 → 快手（串行天然错峰） */
const CHANNEL_ORDER: Channel[] = ["tencent", "xiaohongshu", "xiaohongshu_note", "douyin", "kuaishou"];

export interface PublishOpts {
  force?: boolean;
  client?: SauClient;
  notify?: (date: string, results: PublishResultLine[]) => Promise<void>;
}

let inFlight = false;

/** admin 手动触发 409 判定用 */
export function isPublishInFlight(): boolean {
  return inFlight;
}

function enabledChannels(): Channel[] {
  const raw = (process.env.PUBLISH_PLATFORMS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const p of raw) {
    if (!(p in CHANNEL_ACCOUNT_TYPE)) console.warn(`[publish] 未知平台名跳过：${p}`);
  }
  const known = new Set(raw.filter((p): p is Channel => p in CHANNEL_ACCOUNT_TYPE));
  return CHANNEL_ORDER.filter((p) => known.has(p));
}

export async function publishDailyVideo(
  date: string,
  opts: PublishOpts = {},
): Promise<{ results: PublishResultLine[] }> {
  const baseUrl = process.env.SAU_API_BASE_URL ?? "";
  if (!baseUrl && !opts.client) {
    console.info(`[publish] SAU_API_BASE_URL 未配置，分发关闭 date=${date}`);
    return { results: [] };
  }
  if (inFlight) {
    console.warn(`[publish] 已有分发任务进行中，跳过 date=${date}`);
    return { results: [] };
  }
  const t0 = Date.now();
  const notify = opts.notify ?? notifyPublishResult;
  const results: PublishResultLine[] = [];
  let attempted = false;

  // inFlight=true 紧贴 try：置位与 finally 复位之间不夹任何可能抛错的语句
  inFlight = true;
  try {
    const db = getDb();
    const [row] = db.select({
      video_path: mpArticles.video_path,
      xhs_text: mpArticles.xhs_text,
      xhs_image_path: mpArticles.xhs_image_path,
      xhs_image_count: mpArticles.xhs_image_count,
    })
      .from(mpArticles).where(eq(mpArticles.date, date)).limit(1).all();
    if (!row) {
      console.warn(`[publish] 文章行缺失，放弃分发 date=${date}`);
      return { results: [] };
    }

    const platforms = enabledChannels();
    if (platforms.length === 0) {
      console.info(`[publish] PUBLISH_PLATFORMS 为空，分发关闭 date=${date}`);
      return { results: [] };
    }
    attempted = true;

    const day = getDayPillar(new Date(`${date}T12:00:00+08:00`));
    const meta = buildVideoMeta(date, `${day.gan}${day.zhi}`);
    const client = opts.client ?? createSauClient(baseUrl);
    const fileName = `occult/${date}.mp4`;
    // 幂等查询必须限定 content='daily'：xz 榜是「明日」内容，D-1 晚发布会写入同 date 的
    // (kuaishou/xiaohongshu, ok, content='xz') 行，漏过滤会误短路次日日运线这两个平台
    const existing = db.select().from(mpPublishes)
      .where(and(eq(mpPublishes.date, date), eq(mpPublishes.content, "daily")))
      .all();

    // 账号清单一次拉取（getValidAccounts 逐账号起浏览器验 cookie，慢且重）
    let accounts: Awaited<ReturnType<SauClient["getValidAccounts"]>> = [];
    let accountsError = "";
    try {
      accounts = await client.getValidAccounts();
    } catch (e) {
      accountsError = e instanceof Error ? e.message : String(e);
      console.error(`[publish] 账号校验失败 date=${date}`, e);
    }

    for (const platform of platforms) {
      // 幂等：已 ok 且非 force → 跳过且不进 results（避免重复推送噪音）
      const prev = existing.find((r) => r.platform === platform);
      if (prev?.status === "ok" && !opts.force) continue;

      // 视频渠道在无视频的日子静默短路（图文日更、视频周更是常态，spec xhs-growth-pivot §2④）：
      // 不进 results 不推送，避免每天一条「视频未生成」噪音；查账以 mp_publishes 无该行为准。
      if (platform !== "xiaohongshu_note" && !row.video_path) {
        console.info(`[publish] 视频未生成，跳过视频渠道 platform=${platform} date=${date}`);
        continue;
      }

      let line: PublishResultLine;
      const note = platform === "xiaohongshu_note" ? parseXhsPlainText(row.xhs_text) : null;
      if (accountsError) {
        line = { platform, status: "failed", detail: `SAU 不可用：${accountsError.slice(0, 200)}` };
      } else if (platform === "xiaohongshu_note" && (!row.xhs_image_path || !note)) {
        line = { platform, status: "skipped", detail: "图文素材缺失（图或文案未生成）" };
      } else {
        const account = accounts.find((a) => a.type === CHANNEL_ACCOUNT_TYPE[platform]);
        if (!account) {
          line = { platform, status: "skipped", detail: "未登录（SAU 无该平台账号）" };
        } else if (account.status !== 1) {
          line = { platform, status: "skipped", detail: COOKIE_EXPIRED_DETAIL };
        } else {
          try {
            if (platform === "xiaohongshu_note" && note) {
              const noteFiles = row.xhs_image_count >= 3
                ? [
                    `occult-mp/${date}-xhs.png`,
                    `occult-mp/${date}-xhs-2.png`,
                    `occult-mp/${date}-xhs-3.png`,
                  ]
                : [`occult-mp/${date}-xhs.png`];
              await client.postXhsNote({
                fileNames: noteFiles,
                title: note.title, desc: note.body, tags: note.tags,
                accountFile: account.filePath,
              });
            } else if (platform !== "xiaohongshu_note") {
              await client.postVideo({
                platform, fileName, title: meta.title, tags: meta.tags,
                accountFile: account.filePath,
              });
            }
            line = { platform, status: "ok", detail: "" };
            console.info(`[publish] ok platform=${platform} date=${date}`);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            line = { platform, status: "failed", detail: msg.slice(0, 200) };
            console.error(`[publish] failed platform=${platform} date=${date}`, e);
          }
        }
      }

      db.insert(mpPublishes).values({
        date, platform, status: line.status, detail: line.detail, published_at: Date.now(),
      }).onConflictDoUpdate({
        // content 留空吃 schema default "daily"（本文件是日运视频线，content 恒为 daily）；
        // 唯一索引已改三元 (date, platform, content)，target 必须跟着三元否则 SQLite 报
        // "no unique or exclusion constraint matching the ON CONFLICT specification"
        target: [mpPublishes.date, mpPublishes.platform, mpPublishes.content],
        set: { status: line.status, detail: line.detail, published_at: Date.now() },
      }).run();
      results.push(line);
    }

    console.info(
      `[publish] done date=${date} ms=${Date.now() - t0} results=${results.map((r) => `${r.platform}:${r.status}`).join(",")}`,
    );
    return { results };
  } catch (e) {
    // 永不外抛：已完成的平台结果照常返回并推送
    console.error(`[publish] 分发异常 date=${date} ms=${Date.now() - t0}`, e);
    return { results };
  } finally {
    inFlight = false;
    // 真正尝试过且有新结果才推送（幂等全跳过 / 功能关闭 / in-flight 均不推送）
    if (attempted && results.length > 0) {
      try {
        await notify(date, results);
      } catch (e) {
        console.error(`[publish] 推送异常 date=${date}`, e);
      }
    }
  }
}
