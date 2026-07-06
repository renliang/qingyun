import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { cronRuns } from "@/lib/db/schema";

/**
 * cron 任务执行包装：cron_runs 表记 running→success/failed（spec §2，表 12 既有）。
 * 永不向外抛 —— cron 单次失败等下一窗口或人工介入，不崩进程。
 */
export async function logCronRun(name: string, task: () => Promise<void>): Promise<void> {
  const db = getDb();
  const id = crypto.randomUUID();
  try {
    db.insert(cronRuns).values({ id, task_name: name, status: "running" }).run();
  } catch (e) {
    console.error(`[cron] ${name} 写 running 记录失败`, e);
  }
  try {
    await task();
    db.update(cronRuns)
      .set({ status: "success", finished_at: sql`strftime('%Y-%m-%dT%H:%M:%fZ', 'now')` })
      .where(eq(cronRuns.id, id))
      .run();
  } catch (e) {
    console.error(`[cron] ${name} 执行失败`, e);
    try {
      db.update(cronRuns)
        .set({
          status: "failed",
          finished_at: sql`strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
          error: e instanceof Error ? e.message : String(e),
        })
        .where(eq(cronRuns.id, id))
        .run();
    } catch (e2) {
      console.error(`[cron] ${name} 写 failed 记录失败`, e2);
    }
  }
}
