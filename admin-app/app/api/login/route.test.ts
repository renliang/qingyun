// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import { hashPassword } from "@/lib/password";
import { resetAllForTest } from "@/lib/login-limiter";

const PASSWORD = "correct-horse";

function loginReq(body: unknown, xff?: string): Request {
  return new Request("http://127.0.0.1:3200/api/login", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(xff ? { "x-forwarded-for": xff } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/login 限速（:3200 公网直连，XFF 可伪造 → 全局锁）", () => {
  beforeEach(async () => {
    resetAllForTest();
    process.env.ADMIN_USER = "admin";
    process.env.ADMIN_PASSWORD_HASH = await hashPassword(PASSWORD);
    process.env.ADMIN_SESSION_SECRET = "test-secret";
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("每次轮换 X-Forwarded-For 仍共享同一把锁：5 次失败后第 6 次（新 XFF）也 429", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await POST(loginReq({ user: "admin", password: "wrong" }, `10.0.0.${i}`));
      expect(res.status).toBe(401);
    }
    const res6 = await POST(loginReq({ user: "admin", password: "wrong" }, "203.0.113.99"));
    expect(res6.status).toBe(429);
  });

  it("锁定后即使密码正确（换新 XFF）也 429", async () => {
    for (let i = 0; i < 5; i++) {
      await POST(loginReq({ user: "admin", password: "wrong" }, `10.0.1.${i}`));
    }
    const res = await POST(loginReq({ user: "admin", password: PASSWORD }, "198.51.100.7"));
    expect(res.status).toBe(429);
  });

  it("未锁定时正确密码登录成功 200", async () => {
    const res = await POST(loginReq({ user: "admin", password: PASSWORD }, "192.0.2.1"));
    expect(res.status).toBe(200);
  });
});
