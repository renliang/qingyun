import Database from "better-sqlite3";

let db: Database.Database | null = null;

/**
 * 只读打开主应用 SQLite（spec §2）。
 * readonly: true = 代码层保证 admin 绝不写主库；文件系统层挂 rw（WAL 的 -shm 需要）。
 * fileMustExist: 库不存在直接抛 —— 页面层 try/catch 显示"数据读取失败"。
 */
export function getDb(): Database.Database {
  if (!db) {
    const dbPath = process.env.DB_PATH ?? "/app/data/qingyun.db";
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
  }
  return db;
}
