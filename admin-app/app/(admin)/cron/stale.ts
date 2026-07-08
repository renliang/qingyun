import type { CronRunRow } from "@/lib/queries";
import { parseUtcMs } from "@/lib/time";

/** running 超 1 小时视同 failed（CLAUDE.md 坑 #15：容器重启会残留 running 行） */
export function isStaleRunning(r: Pick<CronRunRow, "status" | "started_at">, nowSql: string): boolean {
  if (r.status !== "running") return false;
  const started = parseUtcMs(r.started_at);
  const now = parseUtcMs(nowSql);
  return now - started > 3600_000;
}
