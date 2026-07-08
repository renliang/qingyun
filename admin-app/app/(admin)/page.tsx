import { getDb } from "@/lib/db";
import {
  getDailyMessageCounts,
  getDashboardStats,
  getIntentCounts,
  utcNowSql,
  type DashboardStats,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

const INTENT_LABELS: Record<string, string> = {
  chat: "对话",
  bazi: "八字",
  meihua: "梅花",
  divination: "求签",
  dream: "解梦",
};

export default function DashboardPage() {
  let stats: DashboardStats | null = null;
  let daily: { day: string; count: number }[] = [];
  let intents: { intent: string; count: number }[] = [];
  let dbError = false;
  try {
    const db = getDb();
    const now = utcNowSql();
    stats = getDashboardStats(db, now);
    daily = getDailyMessageCounts(db, now);
    intents = getIntentCounts(db, now);
  } catch (e) {
    console.error("[admin-dashboard] 数据读取失败", e);
    dbError = true;
  }

  if (dbError || !stats) {
    return (
      <div>
        <h1 style={{ fontSize: 20 }}>数据看板</h1>
        <p style={{ color: "#c0392b" }}>数据读取失败：检查 DB_PATH 与主应用数据卷挂载。</p>
      </div>
    );
  }

  const cards = [
    { label: "总用户", value: stats.totalUsers },
    { label: "总建档", value: stats.totalProfiles },
    { label: "总对话（用户消息）", value: stats.totalMessages },
    { label: "今日新增用户", value: stats.todayNewUsers },
    { label: "今日对话", value: stats.todayMessages },
  ];
  const max = Math.max(1, ...daily.map((d) => d.count));

  return (
    <div>
      <h1 style={{ fontSize: 20, marginBottom: 16 }}>数据看板</h1>
      <section style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        {cards.map((c) => (
          <div key={c.label} style={{ border: "1px solid #eee", borderRadius: 8, padding: "12px 16px", minWidth: 130, background: "#fff" }}>
            <div style={{ fontSize: 12, color: "#8a7a9a" }}>{c.label}</div>
            <div style={{ fontSize: 24, fontWeight: 600 }}>{c.value}</div>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 24 }}>
        <h2 style={{ fontSize: 15, marginBottom: 8 }}>近 7 日对话趋势</h2>
        {daily.map((d) => (
          <div key={d.day} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <span style={{ width: 84, fontSize: 12, color: "#8a7a9a" }}>{d.day}</span>
            <div style={{ flex: 1, background: "#f0ecf7", borderRadius: 4 }}>
              <div style={{ width: `${(d.count / max) * 100}%`, minWidth: d.count > 0 ? 4 : 0, height: 16, background: "#7c5cbf", borderRadius: 4 }} />
            </div>
            <span style={{ width: 40, fontSize: 12, textAlign: "right" }}>{d.count}</span>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 24 }}>
        <h2 style={{ fontSize: 15, marginBottom: 8 }}>近 7 日功能调用</h2>
        {intents.length === 0 ? (
          <p style={{ color: "#8a7a9a", fontSize: 13 }}>近 7 日无调用记录。</p>
        ) : (
          <table style={{ borderCollapse: "collapse", fontSize: 13 }}>
            <tbody>
              {intents.map((r) => (
                <tr key={r.intent}>
                  <td style={{ padding: "4px 16px 4px 0", color: "#8a7a9a" }}>{INTENT_LABELS[r.intent] ?? r.intent}</td>
                  <td style={{ padding: "4px 0", fontWeight: 600 }}>{r.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <p style={{ marginTop: 24, fontSize: 12, color: "#8a7a9a" }}>
        分享回流漏斗（visit/scan/convert）暂在容器日志（grep [slip-share]），埋点落库后接入本页。
      </p>
    </div>
  );
}
