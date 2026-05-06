import "server-only";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";
import { ensureSeeded } from "./seed";

/**
 * SQLite 单例 client + 启动时自动 migrate
 *
 * - DATABASE_URL=file:./dev.db （默认）→ sqlite 文件位于 process.cwd()
 *   （从 web/ 跑时是 web/dev.db；如要从其他 cwd 跑需显式设 DATABASE_URL）
 * - DATABASE_URL=:memory: （vitest 用）→ 内存
 *
 * 自动 migrate：进程首次拿 client 时 idempotent 应用 ../migrations-sqlite/*.sql
 * （drizzle-kit generate 产物，跟随 @occult/db 包发行，不依赖 cwd）。
 */

let cached: ReturnType<typeof create> | null = null;

function resolveSqlitePath(): string {
  const url = process.env.DATABASE_URL ?? "file:./dev.db";
  if (url === ":memory:") return ":memory:";
  if (url.startsWith("file:")) {
    const rel = url.slice("file:".length);
    return path.isAbsolute(rel) ? rel : path.resolve(process.cwd(), rel);
  }
  return url; // 直接当文件路径
}

/**
 * Migrations 目录始终相对源文件解析（packages/db/src/client.ts → packages/db/migrations-sqlite）。
 * 这样无论 cwd 是 web/、packages/db/ 还是 monorepo 根都能正确找到。
 */
function resolveMigrationsFolder(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../migrations-sqlite");
}

function create() {
  const dbPath = resolveSqlitePath();

  if (dbPath !== ":memory:") {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }

  const sqlite = new Database(dbPath);
  // SQLite 推荐设置：WAL 提高并发读 + foreign_keys 强制开
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");

  const db = drizzle(sqlite, { schema });

  // 启动 migrate（dev/prod 都跑；migration 已 apply 时是 no-op）
  const migrationsFolder = resolveMigrationsFolder();
  if (fs.existsSync(migrationsFolder)) {
    try {
      migrate(db, { migrationsFolder });
    } catch (e) {
      console.error("drizzle migrate 失败", e);
      throw e;
    }
  } else {
    console.warn(
      `[db] ${migrationsFolder} 不存在 — 运行 \`pnpm -F @occult/db db:generate\` 后再 \`pnpm -F @occult/db db:migrate\``,
    );
  }

  return { db, sqlite };
}

export function getDb() {
  if (!cached) {
    cached = create();
    try {
      ensureSeeded(cached.db);
    } catch (e) {
      console.error("seed 失败 (可继续运行)", e);
    }
  }
  return cached.db;
}

export function closeDb() {
  if (cached) {
    cached.sqlite.close();
    cached = null;
  }
}
