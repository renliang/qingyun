import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/client", () => ({
  chat: vi.fn(async () => ({ text: "回复A。\n---\n回复B。", tokensUsed: 10 })),
  isAiFallback: (t: string) => t === "__fallback__",
}));

import { POST } from "./route";

const TOKEN = "test-internal-token";

function req(body: unknown, token: string | null = TOKEN): Request {
  return new Request("http://x/api/internal/xhs-reply", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { "x-internal-token": token } : {}),
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => vi.stubEnv("INTERNAL_API_TOKEN", TOKEN));
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/internal/xhs-reply", () => {
  it("无 token / 错 token → 404 掩护", async () => {
    expect((await POST(req({ kind: "slip", slipNumber: 7 }, null))).status).toBe(404);
    expect((await POST(req({ kind: "slip", slipNumber: 7 }, "wrong"))).status).toBe(404);
  });

  it("非法输入 → 400（签号越界 / 未知 kind / 未知生肖）", async () => {
    expect((await POST(req({ kind: "slip", slipNumber: 101 }))).status).toBe(400);
    expect((await POST(req({ kind: "nope" }))).status).toBe(400);
    expect((await POST(req({ kind: "zodiac", zodiac: "猫" }))).status).toBe(400);
  });

  it("slip 正常 → 200 {replies, degraded:false}", async () => {
    const resp = await POST(req({ kind: "slip", slipNumber: 7, comment: "扣7" }));
    expect(resp.status).toBe(200);
    const body = await resp.json();
    expect(body.replies).toEqual(["回复A。", "回复B。"]);
    expect(body.degraded).toBe(false);
  });

  it("zodiac 正常 → 200", async () => {
    const resp = await POST(req({ kind: "zodiac", zodiac: "龙" }));
    expect(resp.status).toBe(200);
  });
});
