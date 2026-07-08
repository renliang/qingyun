import type { CronRunRow } from "@/lib/queries";

/** running 超 1 小时视同 failed（CLAUDE.md 坑 #15：容器重启会残留 running 行） */
export function isStaleRunning(r: Pick<CronRunRow, "status" | "started_at">, nowSql: string): boolean {
  if (r.status !== "running") return false;
  const started = new Date(`${r.started_at.replace(" ", "T")}Z`).getTime();
  const now = new Date(`${nowSql.replace(" ", "T")}Z`).getTime();
  return now - started > 3600_000;
}
