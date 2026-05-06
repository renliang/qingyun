import crypto from "node:crypto";
import { getEnv } from "@occult/core/env";
import { wechatFetch } from "./client";

/**
 * 微信 OAuth 网页授权（snsapi_userinfo）—— state 签名 + authorize URL
 *
 * spec §3.2 流程：
 *   /api/auth/wechat → buildAuthorizeUrl → 跳微信 → callback?code=&state=
 *   → verifyState（HMAC + 5min TTL，防 CSRF + 防重放）
 *
 * state 格式：`{timestamp}.{nonce}.{hex-sha256-hmac}`
 *   - timestamp: ms epoch 文本
 *   - nonce: caller 提供的随机串（用于防重）
 *   - sig: HMAC-SHA256(WECHAT_STATE_SECRET, "{ts}.{nonce}") 的 hex
 *
 * 注意 #14：微信 OAuth 内嵌浏览器 cookie 隔离，调试必须微信开发者工具或真机。
 */

const STATE_TTL_MS = 5 * 60_000;

export function signState(nonce: string): string {
  const env = getEnv();
  const ts = Date.now();
  const payload = `${ts}.${nonce}`;
  const sig = crypto
    .createHmac("sha256", env.WECHAT_STATE_SECRET)
    .update(payload)
    .digest("hex");
  return `${ts}.${nonce}.${sig}`;
}

export interface VerifyStateResult {
  ok: boolean;
  nonce?: string;
  reason?: "malformed" | "bad_sig" | "expired";
}

export function verifyState(state: string): VerifyStateResult {
  const env = getEnv();
  const parts = state.split(".");
  if (parts.length !== 3) return { ok: false, reason: "malformed" };
  const [ts, nonce, sig] = parts;

  // 期望 sig 是 hex 字符串
  const expected = crypto
    .createHmac("sha256", env.WECHAT_STATE_SECRET)
    .update(`${ts}.${nonce}`)
    .digest("hex");

  // 长度先检查，避免 timingSafeEqual 抛错
  if (sig.length !== expected.length) return { ok: false, reason: "bad_sig" };

  // 把双方都按 hex 解析，非法 hex 视为 bad_sig
  let sigBuf: Buffer;
  let expectedBuf: Buffer;
  try {
    sigBuf = Buffer.from(sig, "hex");
    expectedBuf = Buffer.from(expected, "hex");
    if (sigBuf.length !== expectedBuf.length || sigBuf.length === 0) {
      return { ok: false, reason: "bad_sig" };
    }
  } catch {
    return { ok: false, reason: "bad_sig" };
  }

  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return { ok: false, reason: "bad_sig" };

  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Date.now() - tsNum > STATE_TTL_MS || tsNum > Date.now()) {
    return { ok: false, reason: "expired" };
  }

  return { ok: true, nonce };
}

export function buildAuthorizeUrl(nonce: string): string {
  const env = getEnv();
  const url = new URL("https://open.weixin.qq.com/connect/oauth2/authorize");
  url.searchParams.set("appid", env.WECHAT_APPID);
  url.searchParams.set("redirect_uri", env.WECHAT_OA_REDIRECT_URI);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "snsapi_userinfo");
  url.searchParams.set("state", signState(nonce));
  return url.toString() + "#wechat_redirect";
}

/**
 * OAuth code → access_token（per-user，one-shot，2h TTL）
 *
 * 注意：这里的 access_token 是用户级、一次性的，与 M1.5 的全局 cgi-bin/token 不同
 * （Defense #15）。不缓存。
 *
 * 常见 errcode：
 *   - 40029: code been used / invalid（需重新走 OAuth）
 *   - 40163: code reused
 *   - 41008: missing code
 * caller (M1.7) 用 /errcode (\d+)/ 匹配判定具体错误。
 */
export interface OAuthTokenResp {
  access_token: string;
  openid: string;
  unionid?: string;
  expires_in: number;
  refresh_token?: string;
}

export async function exchangeCodeForToken(code: string): Promise<OAuthTokenResp> {
  const env = getEnv();
  const url = new URL("https://api.weixin.qq.com/sns/oauth2/access_token");
  url.searchParams.set("appid", env.WECHAT_APPID);
  url.searchParams.set("secret", env.WECHAT_APPSECRET);
  url.searchParams.set("code", code);
  url.searchParams.set("grant_type", "authorization_code");
  return wechatFetch<OAuthTokenResp>(url.toString());
}

/**
 * 拉取用户 userinfo（snsapi_userinfo scope）。
 *
 * sex/province/city/country 是可选的，部分用户隐私设置会隐藏。
 * unionid 仅当公众号绑定开放平台时返回。
 */
export interface UserinfoResp {
  openid: string;
  nickname: string;
  headimgurl: string;
  unionid?: string;
  sex?: number;
  province?: string;
  city?: string;
  country?: string;
}

export async function fetchUserinfo(accessToken: string, openid: string): Promise<UserinfoResp> {
  const url = new URL("https://api.weixin.qq.com/sns/userinfo");
  url.searchParams.set("access_token", accessToken);
  url.searchParams.set("openid", openid);
  url.searchParams.set("lang", "zh_CN");
  return wechatFetch<UserinfoResp>(url.toString());
}
