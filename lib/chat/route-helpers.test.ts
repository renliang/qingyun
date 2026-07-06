import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/ai/check-rate-limit", () => ({
  checkRateLimit: vi.fn(),
}));

vi.mock("@/lib/ai/rate-limit-events", () => ({
  recordRateLimitEvent: vi.fn(),
}));

import { checkRateLimit } from "@/lib/ai/check-rate-limit";
import { recordRateLimitEvent } from "@/lib/ai/rate-limit-events";
import { enforceRateLimit } from "./route-helpers";

describe("enforceRateLimit 记账（RL-3）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allowed → 返回 null 且记一笔事件", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      used: 1,
      remaining: 7,
      limit: 8,
      intent: "bazi",
    });

    const r = await enforceRateLimit("u-1", "bazi", "八字 AI 解读");

    expect(r).toBeNull();
    expect(recordRateLimitEvent).toHaveBeenCalledWith("u-1", "bazi");
  });

  it("超额 → 返回 429 Response 且不记账", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: false,
      used: 8,
      remaining: 0,
      limit: 8,
      intent: "bazi",
    });

    const r = await enforceRateLimit("u-1", "bazi", "八字 AI 解读");

    expect(r).not.toBeNull();
    expect((r as Response).status).toBe(429);
    expect(recordRateLimitEvent).not.toHaveBeenCalled();
  });
});
