/**
 * 微信公众号 OAuth + access_token / jsapi_ticket 缓存。
 *
 * 子模块：
 *   - ./client      底层 fetch 封装（10s timeout + errcode → throw）
 *   - ./oauth       网页授权（state 签名、authorize URL、code → token、userinfo）
 *   - ./token-store mem + SQLite singleton 双层缓存
 *
 * Plan B 会在 packages/auth/src/wechat-mini/ 下加微信小程序登录（jscode2session 等）。
 */
export * from "./client";
export * from "./oauth";
export * from "./token-store";
