// 用法：node scripts/migrate-xz.mjs <db-path>；幂等（重复执行安全）
//
// ⚠️ 仅可在新代码部署（容器启动 auto-migrate 已应用 0008）之后运行；
//    正常情况下无需手动运行本脚本——lib/db/client.ts 启动时会自动应用
//    db/migrations-sqlite/0008_omniscient_cable.sql（与本脚本 DDL 等价）。
//    若在旧代码在跑时先对生产库执行本脚本，drizzle journal 无 0008 记录，
//    新容器启动会重放 0008 → `table xz_daily already exists` → getDb() 抛错 → 应用起不来。
import Database from "better-sqlite3";

const db = new Database(process.argv[2] ?? "data/qingyun.db");

const cols = db.prepare("SELECT name FROM pragma_table_info('mp_publishes')").all().map((r) => r.name);
if (!cols.includes("content")) {
  db.exec("ALTER TABLE mp_publishes ADD COLUMN content TEXT NOT NULL DEFAULT 'daily'");
}

db.exec("DROP INDEX IF EXISTS idx_mp_publishes_date_platform");
db.exec(
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_mp_publishes_date_platform_content ON mp_publishes(date, platform, content)",
);

db.exec(`CREATE TABLE IF NOT EXISTS xz_daily (
  date TEXT PRIMARY KEY NOT NULL, indices_json TEXT NOT NULL, top3 TEXT NOT NULL,
  script TEXT NOT NULL DEFAULT '', degraded INTEGER NOT NULL DEFAULT 0,
  video_path TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`);

console.log("migrate-xz done");
