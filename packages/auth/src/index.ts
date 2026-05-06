/**
 * @occult/auth — auth + wechat OAuth/token barrel.
 *
 * Submodule deep imports (preferred for tree-shaking):
 *   import { ... } from "@occult/auth/session";
 *   import { ... } from "@occult/auth/wechat/oauth";
 *
 * Plan B will add wechat-mini (微信小程序登录) alongside the existing
 * wechat (公众号 OAuth) submodule — keeping them as separate folders.
 */
export * from "./session";
export * from "./session-keys";
export * from "./cookie-flags";
export * from "./phone-otp";
export * from "./ensure-placeholder-profile";
export * from "./login-bus";
export * from "./wechat/index";
