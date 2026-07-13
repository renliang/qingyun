import { beforeEach, describe, expect, it, vi } from "vitest";

const generateReactVideo = vi.fn();
const isReactVideoInFlight = vi.fn();
vi.mock("@/lib/xz/react-generate", () => ({
  generateReactVideo: (...args: unknown[]) => generateReactVideo(...args),
  isReactVideoInFlight: () => isReactVideoInFlight(),
}));

import { POST } from "./route";

function req(token: string | null, body?: unknown): Request {
  return new Request("http://localhost/api/internal/xz-react/regenerate", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { "x-internal-token": token } : {}) },
    body: body === undefined ? null : JSON.stringify(body),
  });
}

/** 与 route 同式算「今天」（Asia/Shanghai），锁死默认目标日语义（反应梗=当天，不是明天） */
function todayShanghai(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
}

describe("POST /api/internal/xz-react/regenerate", () => {
  beforeEach(() => {
    generateReactVideo.mockReset().mockResolvedValue({ created: true });
    isReactVideoInFlight.mockReset().mockReturnValue(false);
    process.env.INTERNAL_API_TOKEN = "test-token-0123456789";
  });

  it("env 未配置 → 404（fail-closed）", async () => {
    delete process.env.INTERNAL_API_TOKEN;
    expect((await POST(req("anything"))).status).toBe(404);
    expect(generateReactVideo).not.toHaveBeenCalled();
  });

  it("无 token / 错 token → 404", async () => {
    expect((await POST(req(null))).status).toBe(404);
    expect((await POST(req("wrong"))).status).toBe(404);
    expect(generateReactVideo).not.toHaveBeenCalled();
  });

  it("非法 date（格式错 / 日历不存在）→ 400", async () => {
    expect((await POST(req("test-token-0123456789", { date: "bad" }))).status).toBe(400);
    expect((await POST(req("test-token-0123456789", { date: "2026-02-31" }))).status).toBe(400);
    expect(generateReactVideo).not.toHaveBeenCalled();
  });

  it("in-flight → 409 不触发", async () => {
    isReactVideoInFlight.mockReturnValue(true);
    expect((await POST(req("test-token-0123456789", { date: "2026-07-13" }))).status).toBe(409);
    expect(generateReactVideo).not.toHaveBeenCalled();
  });

  it("正确 token + 合法 date → 202 fire-and-forget force:true", async () => {
    const res = await POST(req("test-token-0123456789", { date: "2026-07-13" }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ accepted: true, date: "2026-07-13" });
    expect(generateReactVideo).toHaveBeenCalledWith("2026-07-13", { force: true });
  });

  it("无 date → 用「今天」（Asia/Shanghai）；异步 reject 不影响 202", async () => {
    generateReactVideo.mockRejectedValue(new Error("boom"));
    const res = await POST(req("test-token-0123456789"));
    expect(res.status).toBe(202);
    const [date, opts] = generateReactVideo.mock.calls[0];
    expect(date).toBe(todayShanghai());
    expect(opts).toEqual({ force: true });
    await new Promise((r) => setTimeout(r, 0));
  });
});
