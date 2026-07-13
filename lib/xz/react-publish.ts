import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpPublishes, xzReactDaily } from "@/lib/db/schema";
import {
  buildPublishResultMarkdown,
  COOKIE_EXPIRED_DETAIL,
  type PublishResultLine,
} from "@/lib/notify/publish-result";
import { sendMarkdown } from "@/lib/notify/dingtalk";
import {
  CHANNEL_ACCOUNT_TYPE,
  createSauClient,
  type Platform,
  type SauClient,
} from "@/lib/publish/sau-client";

/**
 * 星座反应梗视频分发编排（星座第二条视频线，2026-07-14）
 *
 * 骨架照抄 lib/xz/publish.ts（各线复制实现、独立演化、勿抽公共模块），差异点：
 * - 账本行恒带 content='xzreact'。⚠️ 三线（daily/xz/xzreact）幂等查询各按 content 过滤，
 *   任何一侧漏过滤都会被同日同平台的他线 ok 行误短路；
 * - 无视频（xz_react_daily 行缺失或 video_path 空）= 整体静默跳过不进账本。
 * 口径同各线：永不外抛、单平台失败不传染、幂等只认 ok、force 无视 ok 重发、
 * 幂等短路不进 results（全 ok 重跑不推送，避免 cron 补跑发重复钉钉）。
 */

const XZ_REACT_CONTENT = "xzreact";

/** 发布顺序固定：快手 → 小红书（串行天然错峰，同运势榜线） */
const XZ_REACT_CHANNELS: Platform[] = ["kuaishou", "xiaohongshu"];

const XZ_REACT_TAGS = ["星座", "搞笑", "十二星座"];

export interface XzReactPublishOpts {
  force?: boolean;
  client?: SauClient;
  notify?: (date: string, results: PublishResultLine[]) => Promise<void>;
}

/** 直接拆字符串取月日（不走 Date：避免宿主时区把日期拨到前一天） */
export function buildReactVideoTitle(date: string): string {
  const [, m, d] = date.split("-");
  return `十二星座遇到这些事的反应｜${Number(m)}月${Number(d)}日`;
}

/**
 * xzreact 专属钉钉推送：复用日运线 markdown 构造，仅把标题改成反应梗前缀
 * （模式同 notifyXzPublishResult，字面量绑定说明见那边注释）。
 */
export async function notifyReactPublishResult(date: string, results: PublishResultLine[]): Promise<void> {
  try {
    const { title, text } = buildPublishResultMarkdown(date, results);
    const ok = await sendMarkdown(
      title.replace("问山分发结果", "问山反应梗分发结果"),
      text.replace("### 问山分发结果", "### 问山反应梗分发结果"),
    );
    if (!ok) console.error(`[xz-react-publish] 分发结果推送未成功 date=${date}`);
  } catch (e) {
    console.error(`[xz-react-publish] 分发结果推送异常 date=${date}`, e);
  }
}

// in-flight 守卫独立于各线（模块级变量天然隔离）
let xzReactPublishInFlight = false;

/** admin 手动触发 409 判定用 */
export function isReactPublishInFlight(): boolean {
  return xzReactPublishInFlight;
}

export async function publishReactVideo(
  date: string,
  opts: XzReactPublishOpts = {},
): Promise<{ results: PublishResultLine[] }> {
  const baseUrl = process.env.SAU_API_BASE_URL ?? "";
  if (!baseUrl && !opts.client) {
    console.info(`[xz-react-publish] SAU_API_BASE_URL 未配置，分发关闭 date=${date}`);
    return { results: [] };
  }
  if (xzReactPublishInFlight) {
    console.warn(`[xz-react-publish] 已有分发任务进行中，跳过 date=${date}`);
    return { results: [] };
  }
  const t0 = Date.now();
  const notify = opts.notify ?? notifyReactPublishResult;
  const results: PublishResultLine[] = [];
  let attempted = false;

  // 置位紧贴 try：与 finally 复位之间不夹任何可能抛错的语句
  xzReactPublishInFlight = true;
  try {
    const db = getDb();
    const [row] = db.select({ video_path: xzReactDaily.video_path })
      .from(xzReactDaily).where(eq(xzReactDaily.date, date)).limit(1).all();
    if (!row?.video_path) {
      console.info(`[xz-react-publish] 反应梗视频未生成，跳过分发 date=${date}`);
      return { results: [] };
    }
    attempted = true;

    const client = opts.client ?? createSauClient(baseUrl);
    const fileName = `occult/${date}-xzreact.mp4`;
    const title = buildReactVideoTitle(date);
    // ⚠️ 核心回归点：幂等查询必须限定 content='xzreact'，漏掉会被 daily/xz 线同日同平台的 ok 行误短路
    const existing = db.select().from(mpPublishes)
      .where(and(eq(mpPublishes.date, date), eq(mpPublishes.content, XZ_REACT_CONTENT)))
      .all();

    // 账号清单一次拉取（getValidAccounts 逐账号起浏览器验 cookie，慢且重）
    let accounts: Awaited<ReturnType<SauClient["getValidAccounts"]>> = [];
    let accountsError = "";
    try {
      accounts = await client.getValidAccounts();
    } catch (e) {
      accountsError = e instanceof Error ? e.message : String(e);
      console.error(`[xz-react-publish] 账号校验失败 date=${date}`, e);
    }

    for (const platform of XZ_REACT_CHANNELS) {
      // 幂等：已 ok 且非 force → 跳过且不进 results（避免重复推送噪音）
      const prev = existing.find((r) => r.platform === platform);
      if (prev?.status === "ok" && !opts.force) continue;

      let line: PublishResultLine;
      if (accountsError) {
        line = { platform, status: "failed", detail: `SAU 不可用：${accountsError.slice(0, 200)}` };
      } else {
        const account = accounts.find((a) => a.type === CHANNEL_ACCOUNT_TYPE[platform]);
        if (!account) {
          line = { platform, status: "skipped", detail: "未登录（SAU 无该平台账号）" };
        } else if (account.status !== 1) {
          line = { platform, status: "skipped", detail: COOKIE_EXPIRED_DETAIL };
        } else {
          try {
            await client.postVideo({
              platform, fileName, title, tags: XZ_REACT_TAGS,
              accountFile: account.filePath,
            });
            line = { platform, status: "ok", detail: "" };
            console.info(`[xz-react-publish] ok platform=${platform} date=${date}`);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            line = { platform, status: "failed", detail: msg.slice(0, 200) };
            console.error(`[xz-react-publish] failed platform=${platform} date=${date}`, e);
          }
        }
      }

      db.insert(mpPublishes).values({
        date, platform, status: line.status, detail: line.detail,
        published_at: Date.now(), content: XZ_REACT_CONTENT,
      }).onConflictDoUpdate({
        // 唯一索引是三元 (date, platform, content)，target 必须跟着三元；
        // values 里显式带 content='xzreact'，冲突只会撞到 xzreact 自己的行，daily/xz 行永不被覆盖
        target: [mpPublishes.date, mpPublishes.platform, mpPublishes.content],
        set: { status: line.status, detail: line.detail, published_at: Date.now() },
      }).run();
      results.push(line);
    }

    console.info(
      `[xz-react-publish] done date=${date} ms=${Date.now() - t0} results=${results.map((r) => `${r.platform}:${r.status}`).join(",")}`,
    );
    return { results };
  } catch (e) {
    // 永不外抛：已完成的平台结果照常返回并推送
    console.error(`[xz-react-publish] 分发异常 date=${date} ms=${Date.now() - t0}`, e);
    return { results };
  } finally {
    xzReactPublishInFlight = false;
    // 真正尝试过且有新结果才推送（幂等全跳过 / 无视频 / 功能关闭 / in-flight 均不推送）
    if (attempted && results.length > 0) {
      try {
        await notify(date, results);
      } catch (e) {
        console.error(`[xz-react-publish] 推送异常 date=${date}`, e);
      }
    }
  }
}
