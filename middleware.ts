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

/**
 * 域名收口（spec A3，2026-07-09 换新域名 wenshanai.com 恢复）：
 * 旧签图 QR / 历史分享链接烧的是 IP 直连或旧域名，301 整体导到 www.wenshanai.com。
 * /api/healthz 豁免 — 探活不该被重定向语义污染。
 * 常量而非 env：middleware 跑在 edge runtime，且这两个值变更频率 = 换机/换域名频率。
 */
const LEGACY_HOSTS = new Set([
  "demo.aifuturex.com",
  "wenshanai.com", // 裸域归一到 www
  // 2026-07-15 www.wenshanai.com 备案通过、腾讯云 SNI 拦截解除 → IP 入口恢复收口。
  // （2026-07-09～07-15 期间这两个 IP 刻意不收口：那时域名 443 被 RST，
  //   IP:3100 是唯一可用的逃生入口，301 过去等于整站自杀。）
  "101.32.221.117:3100", // 香港老机（已退役；历史签图 QR / 分享链接兜底）
  "140.143.168.131:3100", // 现机
]);
const CANONICAL_ORIGIN = "https://www.wenshanai.com";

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

  const host = req.headers.get("host");
  if (host && LEGACY_HOSTS.has(host) && !path.startsWith("/api/healthz")) {
    return NextResponse.redirect(
      `${CANONICAL_ORIGIN}${path}${req.nextUrl.search}`,
      301,
    );
  }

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
