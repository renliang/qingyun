import "server-only";
import type { Channel } from "@/lib/publish/sau-client";
import { sendMarkdown } from "./dingtalk";

/** 分发结果钉钉消息（spec auto-publish §8）——独立于素材消息，成败都发，吞一切错 */

export const PLATFORM_LABEL: Record<Channel, string> = {
  tencent: "视频号",
  xiaohongshu: "小红书",
  xiaohongshu_note: "小红书图文",
  douyin: "抖音",
  kuaishou: "快手",
};

export interface PublishResultLine {
  platform: Channel;
  status: "ok" | "failed" | "skipped";
  detail: string;
}

const RENEW_HINT =
  "cookie 续期：`ssh -L 5409:127.0.0.1:5409 ubuntu@140.143.168.131` 后开 http://127.0.0.1:5409 扫码";

/** cookie 过期 detail 字面量——publish-daily.ts 的 skipped 分支共用此常量，避免措辞漂移导致续期指引静默失效 */
export const COOKIE_EXPIRED_DETAIL = "cookie 过期";

export function buildPublishResultMarkdown(
  date: string,
  results: PublishResultLine[],
): { title: string; text: string } {
  const mark = { ok: "✓", failed: "✗", skipped: "–" } as const;
  const lines = [`### 问山分发结果 ${date}`];
  for (const r of results) {
    const label = PLATFORM_LABEL[r.platform];
    lines.push(`${mark[r.status]} ${label}${r.detail ? `：${r.detail}` : ""}`);
  }
  if (
    results.some(
      (r) => r.detail === COOKIE_EXPIRED_DETAIL || r.detail.startsWith(COOKIE_EXPIRED_DETAIL),
    )
  )
    lines.push(RENEW_HINT);
  return { title: `问山分发结果 ${date}`, text: lines.join("\n\n") };
}

export async function notifyPublishResult(date: string, results: PublishResultLine[]): Promise<void> {
  try {
    const { title, text } = buildPublishResultMarkdown(date, results);
    const ok = await sendMarkdown(title, text);
    if (!ok) console.error(`[publish] 分发结果推送未成功 date=${date}`);
  } catch (e) {
    console.error(`[publish] 分发结果推送异常 date=${date}`, e);
  }
}
