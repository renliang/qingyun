import { NextResponse } from "next/server";
import { verifyPassword } from "@/lib/password";
import { SESSION_COOKIE, SESSION_TTL_SEC, signSession } from "@/lib/session";
import { clearFailures, isLockedOut, recordFailure } from "@/lib/login-limiter";

export const runtime = "nodejs";

function clientKey(req: Request): string {
  // 直连 :3200 没有反代注入 XFF 时退化为全局 key（单管理员场景可接受、更严）
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export async function POST(req: Request): Promise<Response> {
  const user = process.env.ADMIN_USER ?? "";
  const passwordHash = process.env.ADMIN_PASSWORD_HASH ?? "";
  const secret = process.env.ADMIN_SESSION_SECRET ?? "";
  if (!user || !passwordHash || !secret) {
    console.error("[admin-auth] ADMIN_USER/ADMIN_PASSWORD_HASH/ADMIN_SESSION_SECRET 未配置");
    return NextResponse.json({ error: "后台未配置" }, { status: 500 });
  }

  const key = clientKey(req);
  if (isLockedOut(key)) {
    return NextResponse.json({ error: "尝试过多，请 15 分钟后再试" }, { status: 429 });
  }

  let body: { user?: unknown; password?: unknown };
  try {
    body = (await req.json()) as { user?: unknown; password?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  if (typeof body.user !== "string" || typeof body.password !== "string") {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  const passOk = await verifyPassword(body.password, passwordHash);
  if (body.user !== user || !passOk) {
    recordFailure(key);
    console.warn(`[admin-auth] login failed key=${key}`);
    return NextResponse.json({ error: "账号或密码错误" }, { status: 401 });
  }

  clearFailures(key);
  const value = await signSession(Math.floor(Date.now() / 1000) + SESSION_TTL_SEC, secret);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SEC,
    // 不设 secure —— http 直连 IP（spec §4）
  });
  console.info("[admin-auth] login ok");
  return res;
}
