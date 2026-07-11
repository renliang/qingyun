import { beforeEach, describe, expect, it, vi } from "vitest";

const generateXzVideo = vi.fn();
const isXzVideoInFlight = vi.fn();
vi.mock("@/lib/xz/generate", () => ({
  generateXzVideo: (...args: unknown[]) => generateXzVideo(...args),
  isXzVideoInFlight: () => isXzVideoInFlight(),
}));

import { POST } from "./route";

function req(token: string | null, body?: unknown): Request {
  return new Request("http://localhost/api/internal/xz/regenerate", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { "x-internal-token": token } : {}),
    },
    body: body === undefined ? null : JSON.stringify(body),
  });
}

/** 与 route 同式算「明天」（Asia/Shanghai），锁死默认目标日语义 */
function tomorrowShanghai(): string {
  return new Date(Date.now() + 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
}

describe("POST /api/internal/xz/regenerate", () => {
  beforeEach(() => {
    generateXzVideo.mockReset().mockResolvedValue({ created: true });
    isXzVideoInFlight.mockReset().mockReturnValue(false);
    process.env.INTERNAL_API_TOKEN = "test-token-0123456789";
  });

  it("env 未配置 → 404（fail-closed）", async () => {
    delete process.env.INTERNAL_API_TOKEN;
    const res = await POST(req("anything"));
    expect(res.status).toBe(404);
    expect(generateXzVideo).not.toHaveBeenCalled();
  });

  it("无 token / 错 token → 404", async () => {
    expect((await POST(req(null))).status).toBe(404);
    expect((await POST(req("wrong"))).status).toBe(404);
    expect(generateXzVideo).not.toHaveBeenCalled();
  });

  it("非法 date（格式错 / 日历不存在）→ 400", async () => {
    expect((await POST(req("test-token-0123456789", { date: "bad" }))).status).toBe(400);
    expect((await POST(req("test-token-0123456789", { date: "2026-02-31" }))).status).toBe(400);
    expect(generateXzVideo).not.toHaveBeenCalled();
  });

  it("in-flight → 409 不触发", async () => {
    isXzVideoInFlight.mockReturnValue(true);
    const res = await POST(req("test-token-0123456789", { date: "2026-07-13" }));
    expect(res.status).toBe(409);
    expect(generateXzVideo).not.toHaveBeenCalled();
  });

  it("正确 token + 合法 date → 202 fire-and-forget force:true", async () => {
    const res = await POST(req("test-token-0123456789", { date: "2026-07-13" }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ accepted: true, date: "2026-07-13" });
    expect(generateXzVideo).toHaveBeenCalledWith("2026-07-13", { force: true });
  });

  it("无 date → 用「明天」（Asia/Shanghai）；异步任务 reject 不影响 202", async () => {
    generateXzVideo.mockRejectedValue(new Error("boom"));
    const res = await POST(req("test-token-0123456789"));
    expect(res.status).toBe(202);
    const [date, opts] = generateXzVideo.mock.calls[0];
    expect(date).toBe(tomorrowShanghai());
    expect(opts).toEqual({ force: true });
    // 让 fire-and-forget 的 .catch 兜底跑完，避免 unhandled rejection
    await new Promise((r) => setTimeout(r, 0));
  });
});
