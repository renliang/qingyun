import "server-only";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { shouldSecureCookie } from "./cookie-flags";
import { SESSION_COOKIE_KEY } from "./session-keys";

/**
 * 微信绑定的 session（V2.0）
 *
 * - cookie key: qy_uid，值是 users.id
 * - 长期有效（1 年），httpOnly + sameSite=lax (防御 #12)
 * - 由 /api/auth/wechat/callback (M1.7) 在 OAuth 成功后通过 setSessionCookie 写入
 * - middleware.ts (M1.8) 强制：无 cookie -> 302 /api/auth/wechat（页面）/ 401（API）
 *
 * V1.0 的匿名 proxy.ts 已废弃 — V2.0 不再 bootstrap 匿名用户。
 */
export { SESSION_COOKIE_KEY } from "./session-keys";
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export async function getCurrentUserId(): Promise<string | null> {
  const store = await cookies();
  return store.get(SESSION_COOKIE_KEY)?.value ?? null;
}

export async function ensureUserId(): Promise<string> {
  const existing = await getCurrentUserId();
  if (existing) return existing;
  const fresh = crypto.randomUUID();
  await setUserId(fresh);
  return fresh;
}

export async function setUserId(userId: string): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE_KEY, userId, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldSecureCookie(),
    maxAge: ONE_YEAR_SECONDS,
    path: "/",
  });
}

export async function clearUserId(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE_KEY);
}

/**
 * Response 变体 — 把 qy_uid cookie 写在 NextResponse 上而非 cookies() store。
 *
 * Route handler 在返回 `NextResponse.redirect(...)` 时（如 OAuth 回调跳 /onboarding），
 * 必须把 cookie 挂在那个 response 上；调 cookies().set 不会跟随到 redirect 响应。
 *
 * 防御 #12（V2.0 风险 #5）：sameSite=lax，**不**用 None。微信内嵌浏览器对 SameSite=None
 * 的处理不一致，Lax 能在 OAuth 重定向（top-level navigation）下稳定工作。
 */
export function setSessionCookie(res: NextResponse, userId: string): void {
  res.cookies.set(SESSION_COOKIE_KEY, userId, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldSecureCookie(),
    maxAge: ONE_YEAR_SECONDS,
    path: "/",
  });
}

/**
 * 必须有 user — 没 cookie 时抛错（API route 使用），让调用方决定是 401 还是兜底。
 * 大部分场景用 ensureUserId 自动建会更好。
 */
export async function requireUserId(): Promise<string> {
  const id = await getCurrentUserId();
  if (!id) throw new UnauthenticatedError();
  return id;
}

export class UnauthenticatedError extends Error {
  constructor() {
    super("用户会话不存在，请刷新页面");
    this.name = "UnauthenticatedError";
  }
}
