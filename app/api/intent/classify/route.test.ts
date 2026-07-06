import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

const requireUserId = vi.fn();
vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return { ...actual, requireUserId };
});

const checkRateLimit = vi.fn();
vi.mock("@/lib/ai/check-rate-limit", () => ({ checkRateLimit }));

const recordRateLimitEvent = vi.fn();
vi.mock("@/lib/ai/rate-limit-events", () => ({ recordRateLimitEvent }));

const classifyIntent = vi.fn();
vi.mock("@/lib/ai/intent-classifier", () => ({ classifyIntent }));

const { POST } = await import("./route");

function req(body: unknown): Request {
  return new Request("http://localhost:3000/api/intent/classify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("/api/intent/classify — 配额门（TODOS P1, RL-4）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireUserId.mockResolvedValue("u-1");
  });

  it("keyword 命中 → 直接返回，不查配额不记账不调 LLM", async () => {
    const r = await POST(req({ text: "帮我抽一签" }));
    const body = await r.json();
    expect(body.intent).toBe("divination");
    expect(body.source).toBe("keyword");
    expect(body.confidence).toBe(1);
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(recordRateLimitEvent).not.toHaveBeenCalled();
    expect(classifyIntent).not.toHaveBeenCalled();
  });

  it("无命中 + 超额 → 200 软降级 fallback，不记账不调 LLM", async () => {
    checkRateLimit.mockResolvedValue({ allowed: false, used: 60, remaining: 0, limit: 60 });
    const r = await POST(req({ text: "今天天气还不错呀" }));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body).toEqual({ intent: "chat", confidence: 0.5, source: "fallback" });
    expect(recordRateLimitEvent).not.toHaveBeenCalled();
    expect(classifyIntent).not.toHaveBeenCalled();
  });

  it("无命中 + 未超额 → 记账 classify 桶 + 走完整分类", async () => {
    checkRateLimit.mockResolvedValue({ allowed: true, used: 3, remaining: 57, limit: 60 });
    classifyIntent.mockResolvedValue({ intent: "dream", confidence: 0.85, source: "llm" });
    const r = await POST(req({ text: "今天天气还不错呀" }));
    const body = await r.json();
    expect(checkRateLimit).toHaveBeenCalledWith("u-1", "classify");
    expect(recordRateLimitEvent).toHaveBeenCalledWith("u-1", "classify");
    expect(body).toEqual({ intent: "dream", confidence: 0.85, source: "llm" });
  });

  it("未登录 → 401", async () => {
    const { UnauthenticatedError } = await import("@/lib/auth/session");
    requireUserId.mockRejectedValue(new UnauthenticatedError());
    const r = await POST(req({ text: "帮我抽一签" }));
    expect(r.status).toBe(401);
  });

  it("空 text → 400 invalid_input", async () => {
    const r = await POST(req({ text: "" }));
    expect(r.status).toBe(400);
  });

  it("缺 text 字段 → 400 invalid_input", async () => {
    const r = await POST(req({}));
    expect(r.status).toBe(400);
  });

  it("text 超长 (>500) → 400 invalid_input", async () => {
    const r = await POST(req({ text: "a".repeat(501) }));
    expect(r.status).toBe(400);
  });

  it("非法 JSON body → 400 invalid_json", async () => {
    const rawReq = new Request("http://localhost:3000/api/intent/classify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not-json",
    });
    const r = await POST(rawReq);
    expect(r.status).toBe(400);
    const body = await r.json();
    expect(body.error).toBe("invalid_json");
  });
});
