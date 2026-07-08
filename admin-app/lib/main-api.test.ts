import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { regenerateArticle } from "./main-api";

describe("regenerateArticle", () => {
  beforeEach(() => {
    process.env.MAIN_APP_ORIGIN = "http://main.test";
    process.env.INTERNAL_API_TOKEN = "tok-123";
  });
  afterEach(() => vi.unstubAllGlobals());

  it("带 token POST 到主应用，透传 date，返回 json+status", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, degraded: false }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await regenerateArticle("2026-07-01");
    expect(r).toEqual({ status: 200, body: { ok: true, degraded: false } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://main.test/api/internal/mp-daily/regenerate");
    expect(init.headers["x-internal-token"]).toBe("tok-123");
    expect(JSON.parse(init.body)).toEqual({ date: "2026-07-01" });
  });

  it("无 date 传空对象", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await regenerateArticle();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({});
  });

  it("主应用非 2xx → 透传 status，body 尽力解析", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    const r = await regenerateArticle();
    expect(r.status).toBe(404);
  });

  it("网络错误 → status 502", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    const r = await regenerateArticle();
    expect(r.status).toBe(502);
  });
});
