import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpPublishes, xzDaily } from "@/lib/db/schema";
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
 * 星座榜视频分发编排（spec 2026-07-11-xz-daily §5）
 *
 * 骨架照抄 lib/publish/publish-daily.ts 收敛版（各线复制实现、独立演化、勿抽公共模块），差异点：
 * - 渠道固定 kuaishou + xiaohongshu，不吃 PUBLISH_PLATFORMS（那是日运线的开关）；
 * - 账本行恒带 content='xz'。⚠️ 幂等查询必须按 content 过滤，否则会被同日同平台的
 *   daily ok 行误短路（日运线侧已对称加 content='daily' 过滤，两线各查各的账）；
 * - 无视频（xz_daily 行缺失或 video_path 空）= 整体静默跳过不进账本，
 *   查账以 mp_publishes 无 content='xz' 行为准，不是失败。
 * 口径同日运线：永不外抛、单平台失败不传染、幂等只认 ok、force 无视 ok 重发、
 * 幂等短路不进 results（全 ok 重跑不推送，避免 cron 补跑发重复钉钉）。
 */

const XZ_CONTENT = "xz";

/** 发布顺序固定：快手 → 小红书（串行天然错峰） */
const XZ_CHANNELS: Platform[] = ["kuaishou", "xiaohongshu"];

const XZ_TAGS = ["星座运势", "明日运势", "十二星座"];

export interface XzPublishOpts {
  force?: boolean;
  client?: SauClient;
  notify?: (date: string, results: PublishResultLine[]) => Promise<void>;
}

/** 直接拆字符串取月日（不走 Date：避免宿主时区把 +08 的日期拨到前一天） */
export function buildXzVideoTitle(date: string): string {
  const [, m, d] = date.split("-");
  return `明日星座运势榜｜${Number(m)}月${Number(d)}日`;
}

/**
 * xz 专属钉钉推送：复用日运线 markdown 构造（保留 cookie 续期指引），仅把标题改成星座榜前缀。
 * notifyPublishResult 签名不支持前缀定制，故按依赖注入口径在本线包装，不动日运线文件；
 * 字符串替换绑定 buildPublishResultMarkdown 的「问山分发结果」字面量——导出供测试锁死实收标题，
 * 上游措辞漂移时测试先红，避免前缀替换静默失效。
 */
export async function notifyXzPublishResult(date: string, results: PublishResultLine[]): Promise<void> {
  try {
    const { title, text } = buildPublishResultMarkdown(date, results);
    const ok = await sendMarkdown(
      title.replace("问山分发结果", "问山星座榜分发结果"),
      text.replace("### 问山分发结果", "### 问山星座榜分发结果"),
    );
    if (!ok) console.error(`[xz-publish] 分发结果推送未成功 date=${date}`);
  } catch (e) {
    console.error(`[xz-publish] 分发结果推送异常 date=${date}`, e);
  }
}

// in-flight 守卫独立于日运线（模块级变量天然隔离）：两线 cron 错峰但 admin 手动触发可能重叠
let xzPublishInFlight = false;

/** admin 手动触发 409 判定用 */
export function isXzPublishInFlight(): boolean {
  return xzPublishInFlight;
}

export async function publishXzVideo(
  date: string,
  opts: XzPublishOpts = {},
): Promise<{ results: PublishResultLine[] }> {
  const baseUrl = process.env.SAU_API_BASE_URL ?? "";
  if (!baseUrl && !opts.client) {
    console.info(`[xz-publish] SAU_API_BASE_URL 未配置，分发关闭 date=${date}`);
    return { results: [] };
  }
  if (xzPublishInFlight) {
    console.warn(`[xz-publish] 已有分发任务进行中，跳过 date=${date}`);
    return { results: [] };
  }
  const t0 = Date.now();
  const notify = opts.notify ?? notifyXzPublishResult;
  const results: PublishResultLine[] = [];
  let attempted = false;

  // 置位紧贴 try：与 finally 复位之间不夹任何可能抛错的语句
  xzPublishInFlight = true;
  try {
    const db = getDb();
    const [row] = db.select({ video_path: xzDaily.video_path })
      .from(xzDaily).where(eq(xzDaily.date, date)).limit(1).all();
    if (!row?.video_path) {
      console.info(`[xz-publish] 星座榜视频未生成，跳过分发 date=${date}`);
      return { results: [] };
    }
    attempted = true;

    const client = opts.client ?? createSauClient(baseUrl);
    const fileName = `occult/${date}-xz.mp4`;
    const title = buildXzVideoTitle(date);
    // ⚠️ 核心回归点：幂等查询必须限定 content='xz'，漏掉会被日运线同日同平台的 ok 行误短路
    const existing = db.select().from(mpPublishes)
      .where(and(eq(mpPublishes.date, date), eq(mpPublishes.content, XZ_CONTENT)))
      .all();

    // 账号清单一次拉取（getValidAccounts 逐账号起浏览器验 cookie，慢且重）
    let accounts: Awaited<ReturnType<SauClient["getValidAccounts"]>> = [];
    let accountsError = "";
    try {
      accounts = await client.getValidAccounts();
    } catch (e) {
      accountsError = e instanceof Error ? e.message : String(e);
      console.error(`[xz-publish] 账号校验失败 date=${date}`, e);
    }

    for (const platform of XZ_CHANNELS) {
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
              platform, fileName, title, tags: XZ_TAGS,
              accountFile: account.filePath,
            });
            line = { platform, status: "ok", detail: "" };
            console.info(`[xz-publish] ok platform=${platform} date=${date}`);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            line = { platform, status: "failed", detail: msg.slice(0, 200) };
            console.error(`[xz-publish] failed platform=${platform} date=${date}`, e);
          }
        }
      }

      db.insert(mpPublishes).values({
        date, platform, status: line.status, detail: line.detail,
        published_at: Date.now(), content: XZ_CONTENT,
      }).onConflictDoUpdate({
        // 唯一索引是三元 (date, platform, content)，target 必须跟着三元；
        // values 里显式带 content='xz'，冲突只会撞到 xz 自己的行，daily 行永不被覆盖
        target: [mpPublishes.date, mpPublishes.platform, mpPublishes.content],
        set: { status: line.status, detail: line.detail, published_at: Date.now() },
      }).run();
      results.push(line);
    }

    console.info(
      `[xz-publish] done date=${date} ms=${Date.now() - t0} results=${results.map((r) => `${r.platform}:${r.status}`).join(",")}`,
    );
    return { results };
  } catch (e) {
    // 永不外抛：已完成的平台结果照常返回并推送
    console.error(`[xz-publish] 分发异常 date=${date} ms=${Date.now() - t0}`, e);
    return { results };
  } finally {
    xzPublishInFlight = false;
    // 真正尝试过且有新结果才推送（幂等全跳过 / 无视频 / 功能关闭 / in-flight 均不推送）
    if (attempted && results.length > 0) {
      try {
        await notify(date, results);
      } catch (e) {
        console.error(`[xz-publish] 推送异常 date=${date}`, e);
      }
    }
  }
}
