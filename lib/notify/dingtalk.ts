import "server-only";
import { createHmac } from "node:crypto";

/**
 * 钉钉自定义群机器人推送（移植 coin alerts/dingtalk.py，spec daily-video-p2 §4.5b）
 *
 * env：DINGTALK_WEBHOOK（含 access_token 完整地址）、DINGTALK_SECRET（加签密钥 SEC 开头，
 * 关键词安全模式留空）。未配置 webhook 静默返回 false；任何网络/接口错误吞掉返回 false，
 * 推送失败绝不影响生成主流程。
 */

const DEFAULT_TIMEOUT_MS = 10_000;

export interface SendOpts {
  webhook?: string;
  secret?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

/** 加签：HMAC-SHA256(secret, "{ts}\n{secret}") → base64 → urlencode，与钉钉官方/coin 对齐 */
export function signUrl(webhook: string, secret: string, timestampMs: number): string {
  const hmac = createHmac("sha256", secret).update(`${timestampMs}\n${secret}`).digest("base64");
  const sign = encodeURIComponent(hmac);
  const sep = webhook.includes("?") ? "&" : "?";
  return `${webhook}${sep}timestamp=${timestampMs}&sign=${sign}`;
}

export async function sendMarkdown(title: string, text: string, opts: SendOpts = {}): Promise<boolean> {
  const webhook = opts.webhook ?? process.env.DINGTALK_WEBHOOK ?? "";
  const secret = opts.secret ?? process.env.DINGTALK_SECRET ?? "";
  if (!webhook) return false;

  const url = secret ? signUrl(webhook, secret, Date.now()) : webhook;
  const fetchFn = opts.fetchFn ?? fetch;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const resp = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ msgtype: "markdown", markdown: { title, text } }),
      signal: ac.signal,
    });
    const data = (await resp.json()) as { errcode?: number };
    return data.errcode === 0;
  } catch (e) {
    console.error("[notify] 钉钉推送失败", e);
    return false;
  } finally {
    clearTimeout(timer);
  }
}
