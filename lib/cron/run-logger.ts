import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { cronRuns } from "@/lib/db/schema";

const finishedNow = sql`strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

/**
 * cron 任务执行包装：cron_runs 表记 running→success/failed（spec §2，表 12 既有）。
 * 永不向外抛 —— cron 单次失败等下一窗口或人工介入，不崩进程。
 *
 * try 分层：任务执行与 success/failed UPDATE 各自独立捕获——避免任务成功但
 * UPDATE 抛错（如 SQLITE_BUSY）被误记为任务 failed、日志误导排查方向。
 */
export async function logCronRun(name: string, task: () => Promise<void>): Promise<void> {
  const db = getDb();
  const id = crypto.randomUUID();
  try {
    db.insert(cronRuns).values({ id, task_name: name, status: "running" }).run();
  } catch (e) {
    console.error(`[cron] ${name} 写 running 记录失败`, e);
  }

  let taskFailed = false;
  let taskError: unknown;
  try {
    await task();
  } catch (e) {
    taskFailed = true;
    taskError = e;
    console.error(`[cron] ${name} 执行失败`, e);
  }

  if (!taskFailed) {
    try {
      db.update(cronRuns)
        .set({ status: "success", finished_at: finishedNow })
        .where(eq(cronRuns.id, id))
        .run();
    } catch (e) {
      console.error(`[cron] ${name} 写 success 记录失败`, e);
    }
    return;
  }

  try {
    db.update(cronRuns)
      .set({
        status: "failed",
        finished_at: finishedNow,
        error: taskError instanceof Error ? taskError.message : String(taskError),
      })
      .where(eq(cronRuns.id, id))
      .run();
  } catch (e) {
    console.error(`[cron] ${name} 写 failed 记录失败`, e);
  }
}
