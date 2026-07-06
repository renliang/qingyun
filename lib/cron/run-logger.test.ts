import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { cronRuns } from "@/lib/db/schema";
import { logCronRun } from "./run-logger";

const NAME = "test-job-run-logger";
afterEach(() => { getDb().delete(cronRuns).where(eq(cronRuns.task_name, NAME)).run(); });

describe("logCronRun", () => {
  it("成功任务记 success", async () => {
    await logCronRun(NAME, async () => {});
    const rows = getDb().select().from(cronRuns).where(eq(cronRuns.task_name, NAME)).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("success");
    expect(rows[0].finished_at).toBeTruthy();
  });
  it("抛错任务记 failed + error，且不向外抛", async () => {
    await expect(logCronRun(NAME, async () => { throw new Error("boom"); })).resolves.toBeUndefined();
    const rows = getDb().select().from(cronRuns).where(eq(cronRuns.task_name, NAME)).all();
    expect(rows[0].status).toBe("failed");
    expect(rows[0].error).toContain("boom");
  });
});
