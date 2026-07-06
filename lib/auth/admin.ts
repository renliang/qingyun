import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { phoneBind } from "@/lib/db/schema";

/**
 * admin 白名单判定（mp-daily spec §5）：ADMIN_PHONES 逗号分隔 E.164。
 * 空白名单 = 全拒（dev 不配则 admin 功能整体隐身，不影响其他功能）。
 * 纯函数便于测试；env 读取放调用方 / isAdminUser。
 */
export function isAdminPhone(phone: string | null, adminPhones: string): boolean {
  if (!phone || !adminPhones.trim()) return false;
  return adminPhones
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .includes(phone);
}

/**
 * userId → 是否 admin。
 *
 * 手机号不在 users 表（users 只有 id/created_at/updated_at/last_seen_at/
 * privacy_accepted_at），而是在 phone_bind 表（user_id → phone_e164，
 * schema 见 lib/db/schema.ts）。查库失败或用户未绑定手机号一律按非 admin 处理。
 */
export function isAdminUser(userId: string): boolean {
  try {
    const [row] = getDb()
      .select({ phone: phoneBind.phone_e164 })
      .from(phoneBind)
      .where(eq(phoneBind.user_id, userId))
      .limit(1)
      .all();
    return isAdminPhone(row?.phone ?? null, process.env.ADMIN_PHONES ?? "");
  } catch (e) {
    console.error("[mp-daily] isAdminUser 查库失败", e);
    return false;
  }
}
