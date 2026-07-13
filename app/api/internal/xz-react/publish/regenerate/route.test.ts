import { beforeEach, describe, expect, it, vi } from "vitest";

const publishReactVideo = vi.fn();
const isReactPublishInFlight = vi.fn();
vi.mock("@/lib/xz/react-publish", () => ({
  publishReactVideo: (...args: unknown[]) => publishReactVideo(...args),
  isReactPublishInFlight: () => isReactPublishInFlight(),
}));

import { POST } from "./route";

function req(token: string | null, body?: unknown): Request {
  return new Request("http://localhost/api/internal/xz-react/publish/regenerate", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { "x-internal-token": token } : {}) },
    body: body === undefined ? null : JSON.stringify(body),
  });
}

function todayShanghai(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
}

describe("POST /api/internal/xz-react/publish/regenerate", () => {
  beforeEach(() => {
    publishReactVideo.mockReset().mockResolvedValue({ results: [] });
    isReactPublishInFlight.mockReset().mockReturnValue(false);
    process.env.INTERNAL_API_TOKEN = "test-token-0123456789";
  });

  it("env 未配置 / 无 token / 错 token → 404", async () => {
    delete process.env.INTERNAL_API_TOKEN;
    expect((await POST(req("anything"))).status).toBe(404);
    process.env.INTERNAL_API_TOKEN = "test-token-0123456789";
    expect((await POST(req(null))).status).toBe(404);
    expect((await POST(req("wrong"))).status).toBe(404);
    expect(publishReactVideo).not.toHaveBeenCalled();
  });

  it("非法 date → 400；非 boolean force → 400", async () => {
    expect((await POST(req("test-token-0123456789", { date: "bad" }))).status).toBe(400);
    expect((await POST(req("test-token-0123456789", { force: "yes" }))).status).toBe(400);
    expect(publishReactVideo).not.toHaveBeenCalled();
  });

  it("in-flight → 409", async () => {
    isReactPublishInFlight.mockReturnValue(true);
    expect((await POST(req("test-token-0123456789", { date: "2026-07-13" }))).status).toBe(409);
    expect(publishReactVideo).not.toHaveBeenCalled();
  });

  it("默认 force:true；合法 date → 202", async () => {
    const res = await POST(req("test-token-0123456789", { date: "2026-07-13" }));
    expect(res.status).toBe(202);
    expect(publishReactVideo).toHaveBeenCalledWith("2026-07-13", { force: true });
  });

  it("显式 force:false 透传（幂等触发）", async () => {
    await POST(req("test-token-0123456789", { date: "2026-07-13", force: false }));
    expect(publishReactVideo).toHaveBeenCalledWith("2026-07-13", { force: false });
  });

  it("无 date → 用今天", async () => {
    const res = await POST(req("test-token-0123456789"));
    expect(res.status).toBe(202);
    expect(publishReactVideo.mock.calls[0][0]).toBe(todayShanghai());
  });
});
