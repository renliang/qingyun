import { and, count, eq, gte } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { rateLimitEvents } from "@/lib/db/schema";
import {
  isWithinLimit,
  type CountUserMessagesDeps,
  type RateLimitIntent,
  type RateLimitResult,
} from "./rate-limit";

/**
 * 通用入口：数 rate_limit_events 表（TODOS P1 修复后的计数源）
 *
 * 历史：曾数 messages.role="user" 行 — bazi/meihua 只写 assistant 行导致
 * used 恒 0 配额失效，且删会话即重置配额。现在 1 次通过限流的 AI 请求 = 1 行
 * 事件（recordRateLimitEvent），与聊天内容解耦。
 *
 * intent 给定且非 default → 按 intent 桶计；否则数该用户全部事件（老全站口径）。
 */
export async function checkRateLimit(
  userId: string,
  intent?: RateLimitIntent,
): Promise<RateLimitResult> {
  const db = getDb();
  const deps: CountUserMessagesDeps = {
    countUserMessages: async (uid, sinceIso, scopedIntent) => {
      const filters = [
        eq(rateLimitEvents.user_id, uid),
        gte(rateLimitEvents.created_at, sinceIso),
      ];
      if (scopedIntent && scopedIntent !== "default") {
        filters.push(eq(rateLimitEvents.intent, scopedIntent));
      }
      const r = await db
        .select({ n: count() })
        .from(rateLimitEvents)
        .where(and(...filters));
      return r[0]?.n ?? 0;
    },
  };
  return isWithinLimit(userId, deps, { intent });
}
