import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE_KEY } from "@/lib/auth/session";

/**
 * 鉴权 middleware — cookie-presence-only 防御
 *
 * 策略（V2 弹窗登录）：
 *   - 静态/公开（legal / _next / 头像 / OAuth / healthz）→ 放行
 *   - /api/* 业务接口未登录 → 401 JSON（前端 apiFetch 拦截后弹登录窗）
 *   - 页面路由 → 都放行；服务端 requireUserId 抛 UnauthenticatedError 时
 *     由 page 渲染 LoginGate（client）触发底部 Sheet 弹窗，不再整页跳 /login
 */

// 域名收口已撤（2026-07-07）：demo.aifuturex.com 失效，主入口改回 http://140.143.168.131:3100。
// 域名恢复后如需收口，参考 git 历史 spec A3 的 LEGACY_HOSTS 301 实现。

const PUBLIC_PREFIXES = [
  "/api/auth/",
  "/api/healthz",
  "/legal/",
  "/_next/",
  "/favicon",
  "/api/avatar/",
  "/api/logout",
  // 抽签图 PNG（无 PII，仅吃 n+category，有界不可变缓存）— 分享链路要求未登录可打开
  "/api/divination/slip-image/",
  // 日运素材（卡片图/竖图/视频）— HMAC token 鉴权在路由内做，钉钉群直链要求未登录可打开
  "/api/mp-assets/",
  // 内部 API（admin-app 容器间调用）— x-internal-token 鉴权在路由内做（缺失/不匹配 404 掩护），
  // 无 session cookie，middleware 的 401 会误杀（坑 #18）
  "/api/internal/",
];

function isPublic(path: string): boolean {
  return PUBLIC_PREFIXES.some((p) => path.startsWith(p));
}

export function middleware(req: NextRequest): NextResponse {
  const path = req.nextUrl.pathname;

  if (isPublic(path)) return NextResponse.next();

  const session = req.cookies.get(SESSION_COOKIE_KEY)?.value;
  if (session) return NextResponse.next();

  if (path.startsWith("/api/")) {
    return new NextResponse(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
