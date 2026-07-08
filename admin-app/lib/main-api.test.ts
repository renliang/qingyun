import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { regenerateArticle, regeneratePublish, regenerateVideo } from "./main-api";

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

describe("regenerateVideo", () => {
  beforeEach(() => {
    process.env.MAIN_APP_ORIGIN = "http://main.test";
    process.env.INTERNAL_API_TOKEN = "tok-123";
  });
  afterEach(() => vi.unstubAllGlobals());

  it("带 token POST 到主应用 video regenerate，透传 date + status", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, date: "2026-07-08" }), { status: 202 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await regenerateVideo("2026-07-08");
    expect(r).toEqual({ status: 202, body: { accepted: true, date: "2026-07-08" } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://main.test/api/internal/mp-daily/video/regenerate");
    expect(init.headers["x-internal-token"]).toBe("tok-123");
    expect(JSON.parse(init.body)).toEqual({ date: "2026-07-08" });
  });

  it("网络错误 → status 502", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    const r = await regenerateVideo();
    expect(r.status).toBe(502);
  });
});

describe("regeneratePublish", () => {
  beforeEach(() => {
    process.env.MAIN_APP_ORIGIN = "http://main.test";
    process.env.INTERNAL_API_TOKEN = "tok-123";
  });
  afterEach(() => vi.unstubAllGlobals());

  it("带 token POST 到主应用 publish regenerate，透传 date + status", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ accepted: true, date: "2026-07-08" }), { status: 202 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await regeneratePublish("2026-07-08");
    expect(r).toEqual({ status: 202, body: { accepted: true, date: "2026-07-08" } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://main.test/api/internal/mp-daily/publish/regenerate");
    expect(init.headers["x-internal-token"]).toBe("tok-123");
    expect(JSON.parse(init.body)).toEqual({ date: "2026-07-08" });
  });

  it("网络错误 → status 502", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    const r = await regeneratePublish();
    expect(r.status).toBe(502);
  });
});
