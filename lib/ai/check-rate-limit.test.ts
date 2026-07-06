import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { users, rateLimitEvents } from "@/lib/db/schema";
import { evaluateLimit } from "./rate-limit";
import { checkRateLimit } from "./check-rate-limit";

/**
 * checkRateLimit 是 drizzle 包装版（走 DB），需要真实数据库。
 * 这里只测它委托的纯函数 evaluateLimit 行为，drizzle 部分通过
 * route 集成 / e2e 烟测覆盖。
 */
describe("evaluateLimit（rate-limit 内核）", () => {
  beforeEach(() => {
    process.env.RATE_LIMIT_PER_USER_HOURLY = "30";
  });

  it("用量小于上限 → allowed", () => {
    const r = evaluateLimit(5, 30);
    expect(r.allowed).toBe(true);
    expect(r.remaining).toBe(25);
  });

  it("用量等于上限 → 拒绝", () => {
    expect(evaluateLimit(30, 30).allowed).toBe(false);
  });

  it("用量超过上限 → 拒绝且 remaining=0", () => {
    const r = evaluateLimit(99, 30);
    expect(r.allowed).toBe(false);
    expect(r.remaining).toBe(0);
  });

  it("负数 / 浮点用量被规整", () => {
    expect(evaluateLimit(-3, 30).used).toBe(0);
    expect(evaluateLimit(2.7, 30).used).toBe(2);
  });
});

/**
 * checkRateLimit 真实 DB 集成测试（TODOS P1）
 *
 * 计数源从 messages 表切到 rate_limit_events 后的行为断言：
 * 时间窗过滤、intent 过滤、不传 intent 数全部、跨用户隔离。
 */
describe("checkRateLimit（真实 DB，rate_limit_events 计数源）", () => {
  const uid1 = "u-crl-1";
  const uid2 = "u-crl-2";

  beforeEach(async () => {
    const db = getDb();
    // 注意：故意不做 `db.delete(rateLimitEvents)` 全表清空 —— 测试跑在真实
    // sqlite 文件（非 :memory:）上，多个测试文件并行 worker 共享同一物理库，
    // 全表 delete 会把并发跑的其它文件（如 rate-limit-events.test.ts）的行
    // 一起冲掉，导致间歇性 flaky。改为只清自己这组 user 的行，测试间互不干扰。
    await db.delete(rateLimitEvents).where(eq(rateLimitEvents.user_id, uid1));
    await db.delete(rateLimitEvents).where(eq(rateLimitEvents.user_id, uid2));
    await db.insert(users).values({ id: uid1 }).onConflictDoNothing();
    await db.insert(users).values({ id: uid2 }).onConflictDoNothing();
  });

  it("一小时窗口内的事件计入 used，窗口外（1h 前）不计", async () => {
    const db = getDb();
    const now = Date.now();
    const within = new Date(now - 10 * 60 * 1000).toISOString(); // 10 分钟前
    const outside = new Date(now - 90 * 60 * 1000).toISOString(); // 90 分钟前
    await db.insert(rateLimitEvents).values([
      { user_id: uid1, intent: "chat", created_at: within },
      { user_id: uid1, intent: "chat", created_at: within },
      { user_id: uid1, intent: "chat", created_at: outside },
    ]);

    const r = await checkRateLimit(uid1, "chat");
    expect(r.used).toBe(2);
  });

  it("intent 过滤：checkRateLimit(uid, 'bazi') 只数 intent=bazi 的事件", async () => {
    const db = getDb();
    const now = new Date().toISOString();
    await db.insert(rateLimitEvents).values([
      { user_id: uid1, intent: "bazi", created_at: now },
      { user_id: uid1, intent: "bazi", created_at: now },
      { user_id: uid1, intent: "chat", created_at: now },
    ]);

    const r = await checkRateLimit(uid1, "bazi");
    expect(r.used).toBe(2);
    expect(r.limit).toBe(8);
  });

  it("不传 intent（default）→ 数该用户全部事件", async () => {
    const db = getDb();
    const now = new Date().toISOString();
    await db.insert(rateLimitEvents).values([
      { user_id: uid1, intent: "bazi", created_at: now },
      { user_id: uid1, intent: "chat", created_at: now },
      { user_id: uid1, intent: "dream", created_at: now },
    ]);

    const r = await checkRateLimit(uid1);
    expect(r.used).toBe(3);
  });

  it("其他用户的事件不串桶", async () => {
    const db = getDb();
    const now = new Date().toISOString();
    await db.insert(rateLimitEvents).values([
      { user_id: uid1, intent: "chat", created_at: now },
      { user_id: uid2, intent: "chat", created_at: now },
      { user_id: uid2, intent: "chat", created_at: now },
    ]);

    const r1 = await checkRateLimit(uid1, "chat");
    const r2 = await checkRateLimit(uid2, "chat");
    expect(r1.used).toBe(1);
    expect(r2.used).toBe(2);
  });
});
