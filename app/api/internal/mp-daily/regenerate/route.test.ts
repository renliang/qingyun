import { beforeEach, describe, expect, it, vi } from "vitest";

const generateDailyArticle = vi.fn();
vi.mock("@/lib/mp/generate", () => ({
  generateDailyArticle: (...args: unknown[]) => generateDailyArticle(...args),
}));

import { POST } from "./route";

function req(token: string | null, body?: unknown): Request {
  return new Request("http://localhost/api/internal/mp-daily/regenerate", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { "x-internal-token": token } : {}),
    },
    body: body === undefined ? null : JSON.stringify(body),
  });
}

describe("POST /api/internal/mp-daily/regenerate", () => {
  beforeEach(() => {
    generateDailyArticle.mockReset();
    process.env.INTERNAL_API_TOKEN = "test-token-0123456789";
  });

  it("env 未配置 → 404（fail-closed）", async () => {
    delete process.env.INTERNAL_API_TOKEN;
    const res = await POST(req("anything"));
    expect(res.status).toBe(404);
    expect(generateDailyArticle).not.toHaveBeenCalled();
  });

  it("无 token / 错 token → 404", async () => {
    expect((await POST(req(null))).status).toBe(404);
    expect((await POST(req("wrong"))).status).toBe(404);
    expect(generateDailyArticle).not.toHaveBeenCalled();
  });

  it("正确 token 无 date → 用今日 force 生成，返回 degraded", async () => {
    generateDailyArticle.mockResolvedValue({ degraded: false });
    const res = await POST(req("test-token-0123456789"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, degraded: false });
    const [date, opts] = generateDailyArticle.mock.calls[0];
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(opts).toEqual({ force: true });
  });

  it("显式 date 生效；非法 date 400", async () => {
    generateDailyArticle.mockResolvedValue({ degraded: true });
    const res = await POST(req("test-token-0123456789", { date: "2026-07-01" }));
    expect(res.status).toBe(200);
    expect(generateDailyArticle).toHaveBeenCalledWith("2026-07-01", { force: true });
    expect((await POST(req("test-token-0123456789", { date: "bad" }))).status).toBe(400);
  });

  it("generateDailyArticle 抛错 → 400", async () => {
    generateDailyArticle.mockRejectedValue(new Error("boom"));
    expect((await POST(req("test-token-0123456789", { date: "2026-02-31" }))).status).toBe(400);
  });
});
