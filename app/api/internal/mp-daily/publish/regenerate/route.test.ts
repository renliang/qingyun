import { beforeEach, describe, expect, it, vi } from "vitest";

const publishDailyVideo = vi.fn();
const isPublishInFlight = vi.fn();
vi.mock("@/lib/publish/publish-daily", () => ({
  publishDailyVideo: (...args: unknown[]) => publishDailyVideo(...args),
  isPublishInFlight: () => isPublishInFlight(),
}));

import { POST } from "./route";

function req(token: string | null, body?: unknown): Request {
  return new Request("http://localhost/api/internal/mp-daily/publish/regenerate", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { "x-internal-token": token } : {}),
    },
    body: body === undefined ? null : JSON.stringify(body),
  });
}

describe("POST /api/internal/mp-daily/publish/regenerate", () => {
  beforeEach(() => {
    publishDailyVideo.mockReset().mockResolvedValue({ results: [] });
    isPublishInFlight.mockReset().mockReturnValue(false);
    process.env.INTERNAL_API_TOKEN = "test-token-0123456789";
  });

  it("env 未配置 → 404（fail-closed）", async () => {
    delete process.env.INTERNAL_API_TOKEN;
    const res = await POST(req("anything"));
    expect(res.status).toBe(404);
    expect(publishDailyVideo).not.toHaveBeenCalled();
  });

  it("无 token / 错 token → 404", async () => {
    expect((await POST(req(null))).status).toBe(404);
    expect((await POST(req("wrong"))).status).toBe(404);
    expect(publishDailyVideo).not.toHaveBeenCalled();
  });

  it("非法 date（格式错 / 日历不存在）→ 400", async () => {
    expect((await POST(req("test-token-0123456789", { date: "bad" }))).status).toBe(400);
    expect((await POST(req("test-token-0123456789", { date: "2026-02-31" }))).status).toBe(400);
    expect(publishDailyVideo).not.toHaveBeenCalled();
  });

  it("in-flight → 409 不触发", async () => {
    isPublishInFlight.mockReturnValue(true);
    const res = await POST(req("test-token-0123456789", { date: "2026-07-08" }));
    expect(res.status).toBe(409);
    expect(publishDailyVideo).not.toHaveBeenCalled();
  });

  it("正确 token + 合法 date → 202 fire-and-forget force:true", async () => {
    const res = await POST(req("test-token-0123456789", { date: "2026-07-08" }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ accepted: true, date: "2026-07-08" });
    expect(publishDailyVideo).toHaveBeenCalledWith("2026-07-08", { force: true });
  });

  it("无 date → 用今日；异步任务 reject 不影响 202", async () => {
    publishDailyVideo.mockRejectedValue(new Error("boom"));
    const res = await POST(req("test-token-0123456789"));
    expect(res.status).toBe(202);
    const [date, opts] = publishDailyVideo.mock.calls[0];
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(opts).toEqual({ force: true });
    await new Promise((r) => setTimeout(r, 0));
  });

  it("force:false → 幂等触发（已 ok 渠道跳过）；非布尔 force → 400", async () => {
    const res = await POST(req("test-token-0123456789", { date: "2026-07-08", force: false }));
    expect(res.status).toBe(202);
    expect(publishDailyVideo).toHaveBeenCalledWith("2026-07-08", { force: false });

    publishDailyVideo.mockClear();
    expect((await POST(req("test-token-0123456789", { force: "yes" }))).status).toBe(400);
    expect(publishDailyVideo).not.toHaveBeenCalled();
  });
});
