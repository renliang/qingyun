import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/session";

/** 全站鉴权墙（spec §4）：/login 与 /api/login 之外全部要求有效 session。 */
export async function middleware(req: NextRequest): Promise<NextResponse> {
  const cookie = req.cookies.get(SESSION_COOKIE)?.value;
  const ok = await verifySession(
    cookie,
    process.env.ADMIN_SESSION_SECRET ?? "",
    Math.floor(Date.now() / 1000),
  );
  if (ok) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = {
  // 放行：登录页、登录接口、Next 静态资源、favicon
  matcher: ["/((?!login|api/login|_next/static|_next/image|favicon.ico).*)"],
};
