import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * 素材路由 HMAC token（spec daily-video-p2 §4.5c）
 *
 * token = HMAC-SHA256(SESSION_SECRET, "mp-assets:{date}") hex 前 32 字符。
 * 按日期确定、不过期：素材本身是待公开发布内容，泄露单日 token 只暴露该日素材。
 */

function computeToken(date: string, secret: string): string {
  return createHmac("sha256", secret).update(`mp-assets:${date}`).digest("hex").slice(0, 32);
}

export function assetToken(date: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET 未配置，无法签发素材 token");
  return computeToken(date, secret);
}

export function verifyAssetToken(date: string, token: string): boolean {
  const secret = process.env.SESSION_SECRET;
  if (!secret || token.length !== 32) return false;
  const expected = Buffer.from(computeToken(date, secret));
  const actual = Buffer.from(token);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
