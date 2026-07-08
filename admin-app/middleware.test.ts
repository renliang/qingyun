import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "./middleware";
import { SESSION_COOKIE, signSession } from "./lib/session";

const SECRET = "mw-test-secret";

function req(path: string, cookie?: string): NextRequest {
  const r = new NextRequest(`http://127.0.0.1:3200${path}`);
  if (cookie) r.cookies.set(SESSION_COOKIE, cookie);
  return r;
}

describe("middleware", () => {
  it("无 cookie 访问页面 → 302 /login", async () => {
    process.env.ADMIN_SESSION_SECRET = SECRET;
    const res = await middleware(req("/"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
  });

  it("无 cookie 访问 API → 401 JSON", async () => {
    process.env.ADMIN_SESSION_SECRET = SECRET;
    const res = await middleware(req("/api/mp-daily/regenerate"));
    expect(res.status).toBe(401);
  });

  it("有效 cookie 放行", async () => {
    process.env.ADMIN_SESSION_SECRET = SECRET;
    const v = await signSession(Math.floor(Date.now() / 1000) + 3600, SECRET);
    const res = await middleware(req("/", v));
    expect(res.status).toBe(200); // NextResponse.next()
  });

  it("secret 未配置 → 即使带任意 cookie 也拒", async () => {
    delete process.env.ADMIN_SESSION_SECRET;
    const res = await middleware(req("/", "123.abc"));
    expect(res.status).toBe(307);
  });
});
