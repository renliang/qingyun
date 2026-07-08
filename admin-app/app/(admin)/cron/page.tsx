import { getDb } from "@/lib/db";
import { getCronRuns, utcNowSql, type CronRunRow } from "@/lib/queries";

export const dynamic = "force-dynamic";

/** running 超 1 小时视同 failed（CLAUDE.md 坑 #15：容器重启会残留 running 行） */
function isStaleRunning(r: CronRunRow, nowSql: string): boolean {
  return r.status === "running" && r.started_at < nowSql && nowSql.slice(0, 13) > addHour(r.started_at);
}

/** "YYYY-MM-DD HH:MM:SS" + 1h 的前 13 位（比较用） */
function addHour(ts: string): string {
  const d = new Date(`${ts.replace(" ", "T")}Z`);
  return new Date(d.getTime() + 3600_000).toISOString().slice(0, 13);
}

function durationMs(r: CronRunRow): string {
  if (!r.finished_at) return "—";
  const ms =
    new Date(`${r.finished_at.replace(" ", "T")}Z`).getTime() -
    new Date(`${r.started_at.replace(" ", "T")}Z`).getTime();
  return `${ms} ms`;
}

/** UTC 串转北京时间显示 */
function beijing(ts: string): string {
  return new Date(new Date(`${ts.replace(" ", "T")}Z`).getTime() + 8 * 3600_000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

export default function CronPage() {
  let rows: CronRunRow[] = [];
  let dbError = false;
  const nowSql = utcNowSql();
  try {
    rows = getCronRuns(getDb(), 50);
  } catch (e) {
    console.error("[admin-cron] 数据读取失败", e);
    dbError = true;
  }

  if (dbError) {
    return (
      <main>
        <h1 style={{ fontSize: 20 }}>跑批记录</h1>
        <p style={{ color: "#c0392b" }}>数据读取失败：检查 DB_PATH 与主应用数据卷挂载。</p>
      </main>
    );
  }

  return (
    <main>
      <h1 style={{ fontSize: 20, marginBottom: 16 }}>跑批记录（最近 50 条）</h1>
      {rows.length === 0 ? (
        <p style={{ color: "#8a7a9a" }}>暂无记录。</p>
      ) : (
        <table style={{ borderCollapse: "collapse", fontSize: 13, width: "100%" }}>
          <thead>
            <tr style={{ textAlign: "left", color: "#8a7a9a" }}>
              <th style={{ padding: "4px 8px" }}>任务</th>
              <th style={{ padding: "4px 8px" }}>状态</th>
              <th style={{ padding: "4px 8px" }}>开始（北京）</th>
              <th style={{ padding: "4px 8px" }}>耗时</th>
              <th style={{ padding: "4px 8px" }}>错误</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const stale = isStaleRunning(r, nowSql);
              const color = r.status === "failed" || stale ? "#c0392b" : r.status === "running" ? "#b8860b" : "#2d7a4f";
              return (
                <tr key={r.id} style={{ borderTop: "1px solid #eee" }}>
                  <td style={{ padding: "4px 8px" }}>{r.task_name}</td>
                  <td style={{ padding: "4px 8px", color, fontWeight: 600 }}>
                    {r.status}
                    {stale ? "（超 1h，疑似失败）" : ""}
                  </td>
                  <td style={{ padding: "4px 8px" }}>{beijing(r.started_at)}</td>
                  <td style={{ padding: "4px 8px" }}>{durationMs(r)}</td>
                  <td style={{ padding: "4px 8px", color: "#c0392b", maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {r.error ?? ""}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </main>
  );
}
