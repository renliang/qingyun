import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

const { GET } = await import("./route");

function req(path: string, cookie?: string): Request {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  return new Request(`http://localhost:3000${path}`, { headers });
}

function ctx(n: string) {
  return { params: Promise.resolve({ n }) };
}

describe("/s/[n]/go — CTA 302 分流", () => {
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    info = vi.spyOn(console, "info").mockImplementation(() => {});
    return () => info.mockRestore();
  });

  it("无 session → 302 /onboarding?src=share", async () => {
    const r = await GET(req("/s/7/go?d=career"), ctx("7"));
    expect(r.status).toBe(302);
    expect(new URL(r.headers.get("location")!).pathname).toBe("/onboarding");
    expect(new URL(r.headers.get("location")!).searchParams.get("src")).toBe("share");
  });

  it("有 session → 302 /chat?src=share", async () => {
    const r = await GET(req("/s/7/go?d=career", "qy_uid=abc-123"), ctx("7"));
    expect(r.status).toBe(302);
    expect(new URL(r.headers.get("location")!).pathname).toBe("/chat");
  });

  it("记 cta 埋点（含 session 位）", async () => {
    await GET(req("/s/7/go?d=career"), ctx("7"));
    expect(info).toHaveBeenCalledWith("[slip-share] cta slip=7 d=career session=0");
  });

  it("d 非法 → 埋点降级 overall，仍正常分流", async () => {
    const r = await GET(req("/s/7/go?d=bogus"), ctx("7"));
    expect(r.status).toBe(302);
    expect(info).toHaveBeenCalledWith("[slip-share] cta slip=7 d=overall session=0");
  });

  it("n 非法 → 404", async () => {
    const r = await GET(req("/s/999/go"), ctx("999"));
    expect(r.status).toBe(404);
  });

  it("畸形 n（7abc）→ 404，与落地页口径一致", async () => {
    const r = await GET(req("/s/7abc/go?d=career"), ctx("7abc"));
    expect(r.status).toBe(404);
  });
});
