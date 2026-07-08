import { createHmac } from "node:crypto";

/**
 * 主应用素材公开路由的 HMAC token（与主应用 lib/mp/asset-token.ts 同算法）。
 *
 * token = HMAC-SHA256(SESSION_SECRET, "mp-assets:{date}") hex 前 32 字符。
 * SESSION_SECRET 两容器共享（.env.prod），admin 只签发不校验。
 */
export function assetToken(date: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET 未配置，无法签发素材 token");
  return createHmac("sha256", secret).update(`mp-assets:${date}`).digest("hex").slice(0, 32);
}
