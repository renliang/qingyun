import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { getDb } = await import("@/lib/db/client");
const { users, rateLimitEvents } = await import("@/lib/db/schema");
const { recordRateLimitEvent } = await import("./rate-limit-events");

describe("recordRateLimitEvent", () => {
  beforeEach(async () => {
    const db = getDb();
    await db.delete(rateLimitEvents);
    await db.insert(users).values({ id: "u-rle-1" }).onConflictDoNothing();
  });

  it("插入一行：user_id + intent + ISO created_at", async () => {
    await recordRateLimitEvent("u-rle-1", "bazi");
    const db = getDb();
    const rows = await db.select().from(rateLimitEvents);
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
