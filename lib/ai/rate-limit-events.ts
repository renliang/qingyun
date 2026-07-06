import { getDb } from "@/lib/db/client";
import { rateLimitEvents } from "@/lib/db/schema";
import type { RateLimitIntent } from "./rate-limit";

/**
 * 记一笔 AI 配额消耗（TODOS P1 限流恒0 修复）
 *
 * 调用时机：限流检查通过后、发起 LLM 前 — 流式长挂请求也先占额。
 * 失败吞掉（fail-open 与 checkRateLimit 对齐）：记账挂了不该拦业务，
 * 但要留日志供监控。
 */
export async function recordRateLimitEvent(
  userId: string,
  intent: RateLimitIntent,
): Promise<void> {
  try {
    await getDb().insert(rateLimitEvents).values({ user_id: userId, intent });
  } catch (err) {
    console.error("[rate-limit] recordRateLimitEvent 写入失败", err);
  }
}
