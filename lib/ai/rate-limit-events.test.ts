import { describe, it, expect, beforeEach, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("server-only", () => ({}));

const { getDb } = await import("@/lib/db/client");
const { users, rateLimitEvents } = await import("@/lib/db/schema");
const { recordRateLimitEvent } = await import("./rate-limit-events");

describe("recordRateLimitEvent", () => {
  beforeEach(async () => {
    const db = getDb();
    // 注意：故意只清本文件自己用的 "u-rle-1" 行，不做全表 delete ——
    // 测试跑在真实 sqlite 文件（非 :memory:）上，多个测试文件并行 worker
    // 共享同一物理库，全表 delete 会冲掉并发跑的其它文件（如
    // check-rate-limit.test.ts）的行，导致间歇性 flaky。
    await db.delete(rateLimitEvents).where(eq(rateLimitEvents.user_id, "u-rle-1"));
    await db.insert(users).values({ id: "u-rle-1" }).onConflictDoNothing();
  });

  it("插入一行：user_id + intent + ISO created_at", async () => {
    await recordRateLimitEvent("u-rle-1", "bazi");
    const db = getDb();
    const rows = await db
      .select()
      .from(rateLimitEvents)
      .where(eq(rateLimitEvents.user_id, "u-rle-1"));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.user_id).toBe("u-rle-1");
    expect(rows[0]!.intent).toBe("bazi");
    expect(new Date(rows[0]!.created_at).getTime()).not.toBeNaN();
  });

  it("写入失败不抛错（fail-open，只留日志）", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    // 不存在的 user 触发 FK 失败
    await expect(recordRateLimitEvent("u-not-exist", "bazi")).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});
