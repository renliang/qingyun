// 看板/文章/cron 的 raw SQL 查询（spec §5）。全部接受注入的 db，纯查询可测。
// created_at 为 UTC "YYYY-MM-DD HH:MM:SS"；北京口径用 date(col,'+8 hours') 折算。
import type { Database } from "better-sqlite3";

export interface DashboardStats {
  totalUsers: number;
  totalProfiles: number;
  totalMessages: number;
  todayNewUsers: number;
  todayMessages: number;
}

export interface ArticleRow {
  date: string;
  content_html: string;
  degraded: number;
  card_image_path: string;
  xhs_text: string;
  xhs_image_path: string;
  /** 空串 = 未生成/失败 */
  video_path: string;
  xhs_image_count: number;
  xhs_interactive_text: string;
}

export interface PublishRow {
  /** tencent / xiaohongshu / douyin / kuaishou */
  platform: string;
  /** ok / failed / skipped */
  status: string;
  detail: string;
  /** epoch ms */
  published_at: number;
}

export interface CronRunRow {
  id: string;
  task_name: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  affected_rows: number | null;
  error: string | null;
}

/** SQLite CURRENT_TIMESTAMP 同款格式的当前 UTC 串 */
export function utcNowSql(now: Date = new Date()): string {
  return now.toISOString().slice(0, 19).replace("T", " ");
}

/** 北京时区的今天 YYYY-MM-DD */
export function beijingToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

function count(db: Database, sql: string, ...params: unknown[]): number {
  const row = db.prepare(sql).get(...params) as { n: number };
  return row.n;
}

export function getDashboardStats(db: Database, nowSql: string): DashboardStats {
  return {
    totalUsers: count(db, "SELECT count(*) n FROM users"),
    totalProfiles: count(db, "SELECT count(*) n FROM profiles"),
    totalMessages: count(db, "SELECT count(*) n FROM messages WHERE role='user'"),
    todayNewUsers: count(
      db,
      "SELECT count(*) n FROM users WHERE date(created_at,'+8 hours') = date(?, '+8 hours')",
      nowSql,
    ),
    todayMessages: count(
      db,
      "SELECT count(*) n FROM messages WHERE role='user' AND date(created_at,'+8 hours') = date(?, '+8 hours')",
      nowSql,
    ),
  };
}

/** 近 days 日（含今天）的用户消息数，北京日期分桶、缺日补 0、日期升序 */
export function getDailyMessageCounts(
  db: Database,
  nowSql: string,
  days = 7,
): { day: string; count: number }[] {
  const rows = db
    .prepare(
      `SELECT date(created_at,'+8 hours') day, count(*) count
       FROM messages
       WHERE role='user' AND date(created_at,'+8 hours') > date(?, '+8 hours', ?)
       GROUP BY day`,
    )
    .all(nowSql, `-${days} days`) as { day: string; count: number }[];
  const byDay = new Map(rows.map((r) => [r.day, r.count]));
  const out: { day: string; count: number }[] = [];
  const today = db.prepare("SELECT date(?, '+8 hours') d").get(nowSql) as { d: string };
  for (let i = days - 1; i >= 0; i--) {
    const { d } = db
      .prepare("SELECT date(?, ?) d")
      .get(today.d, `-${i} days`) as { d: string };
    out.push({ day: d, count: byDay.get(d) ?? 0 });
  }
  return out;
}

/** 近 days 日 rate_limit_events 按 intent 聚合，量大在前 */
export function getIntentCounts(
  db: Database,
  nowSql: string,
  days = 7,
): { intent: string; count: number }[] {
  return db
    .prepare(
      `SELECT intent, count(*) count
       FROM rate_limit_events
       WHERE date(created_at,'+8 hours') > date(?, '+8 hours', ?)
       GROUP BY intent ORDER BY count DESC, intent`,
    )
    .all(nowSql, `-${days} days`) as { intent: string; count: number }[];
}

export function getRecentArticles(db: Database, limit = 7): ArticleRow[] {
  return db
    .prepare(
      `SELECT date, content_html, degraded, card_image_path, xhs_text, xhs_image_path, video_path,
              xhs_image_count, xhs_interactive_text
       FROM mp_articles ORDER BY date DESC LIMIT ?`,
    )
    .all(limit) as ArticleRow[];
}

/** 某日分发结果（mp_publishes，(date,platform) 唯一），按 platform 排序 */
export function getPublishes(db: Database, date: string): PublishRow[] {
  return db
    .prepare(
      `SELECT platform, status, detail, published_at
       FROM mp_publishes WHERE date = ? ORDER BY platform`,
    )
    .all(date) as PublishRow[];
}

export interface XzRow {
  date: string;
  /** TOP3 星座名 JSON array 串 */
  top3: string;
  script: string;
  degraded: number;
  /** 空串 = 未生成/失败 */
  video_path: string;
}

/** 星座榜当行：明日优先，无则今日（xz_daily 目标日=明天，spec 2026-07-11-xz-daily） */
export function getXzRow(db: Database, today: string, tomorrow: string): XzRow | undefined {
  return db
    .prepare(
      `SELECT date, top3, script, degraded, video_path
       FROM xz_daily WHERE date IN (?, ?) ORDER BY date DESC LIMIT 1`,
    )
    .get(today, tomorrow) as XzRow | undefined;
}

export function getCronRuns(db: Database, limit = 50): CronRunRow[] {
  return db
    .prepare(
      `SELECT id, task_name, started_at, finished_at, status, affected_rows, error
       FROM cron_runs ORDER BY started_at DESC LIMIT ?`,
    )
    .all(limit) as CronRunRow[];
}
