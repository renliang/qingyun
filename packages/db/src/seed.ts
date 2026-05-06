import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { sql } from "drizzle-orm";
import { slips } from "./schema";
import { SLIPS_V2 } from "../seed/slips-v2";
import { seedToSpecLevel } from "@occult/core/divination/slip-level";

type Db = BetterSQLite3Database<Record<string, unknown>>;

/**
 * 进程启动 idempotent seed（M3.1 接入 100 签）
 *
 * - 启动时 COUNT(*) FROM slips：0 时批量 INSERT 100 条；非 0 跳过
 * - level 走 seedToSpecLevel 映射到 spec 5 级
 * - category_readings 用 JSON 存（DB schema text）
 *
 * gua64 / shensha 等表后续 M3.16+ 再 seed。
 */
export function ensureSeeded(db: Db): void {
  try {
    seedSlips(db);
  } catch (e) {
    console.error("ensureSeeded: slips seed 失败", e);
  }
}

function seedSlips(db: Db): void {
  // noUncheckedIndexedAccess（base tsconfig）下 db.all() 的元素是 T | undefined。
  // SELECT COUNT(*) 必有 1 行，但显式 narrow 才能跨包 typecheck。
  const countRows = db.all<{ n: number }>(
    sql`SELECT COUNT(*) AS n FROM slips`,
  );
  const countHead = countRows[0];
  if (countHead && countHead.n >= 100) return;

  const rows = SLIPS_V2.map((s) => ({
    number: s.number,
    level: seedToSpecLevel(s.level),
    title: s.title,
    poem: s.poem,
    default_reading: s.readings.综合运势,
    category_readings: JSON.stringify(s.readings),
  }));

  // 批量 insert with onConflict ignore（避免重启时唯一键碰撞）
  db.insert(slips).values(rows).onConflictDoNothing().run();
}
