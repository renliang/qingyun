import { unlinkSync, existsSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

/**
 * dev DB 重置 — rm 文件 → 新建 sqlite → drizzle migrate（与运行时 getDb() 同 schema）
 *
 * 重置后 schema 与 packages/db/src/schema.ts 完全一致：
 *   - 走 packages/db/migrations-sqlite/ 里所有 .sql（当前是 0000_init.sql 一把建完）
 *   - FTS5 虚表 + sync trigger 已合进 0000_init.sql，不再单独注入
 *
 * 安全：NODE_ENV=production 直接拒；强制覆盖设 ALLOW_PROD_DB_RESET=1。
 *
 * 注意：不通过 @occult/db 的 getDb()，因为后者 `import "server-only"` 在
 * Node 脚本里会抛错（只能在 RSC / Next runtime 内使用）。
 */

if (process.env.NODE_ENV === "production" && process.env.ALLOW_PROD_DB_RESET !== "1") {
  console.error("FAIL: db-reset 拒绝在 NODE_ENV=production 下运行；设 ALLOW_PROD_DB_RESET=1 强制。");
  process.exit(1);
}

const DB = (process.env.DATABASE_URL ?? "file:./dev.db").replace(/^file:/, "");
const ABS = path.isAbsolute(DB) ? DB : path.resolve(process.cwd(), DB);

for (const ext of ["", "-wal", "-shm"]) {
  const f = ABS + ext;
  if (existsSync(f)) unlinkSync(f);
}

const sqlite = new Database(ABS);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");
const db = drizzle(sqlite);

// migrations 现在归 @occult/db，路径相对仓库根：packages/db/migrations-sqlite
const migrationsFolder = path.resolve(__dirname, "../packages/db/migrations-sqlite");
migrate(db, { migrationsFolder });
sqlite.close();

console.log("DB reset:", ABS);
