import { NextResponse } from "next/server";
import { z } from "zod";
import { classifyByKeyword } from "@/lib/ai/intent";
import { classifyIntent } from "@/lib/ai/intent-classifier";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/ai/check-rate-limit";
import { recordRateLimitEvent } from "@/lib/ai/rate-limit-events";

export const runtime = "nodejs";

/**
 * /api/intent/classify — 前端预判端点（M2.27, spec §4.2）
 *
 * - 仅返回意图分类，不写 messages / 不计费 / 不调摘要器
 * - 用途：ChatInput 在用户输入时 debounce 调用，预测意图
 *   让前端提前展示 "你是想 X 吗？" 的引导卡，减少回合数
 * - 直接复用 lib/ai/intent-classifier.ts 的 keyword + LLM 兜底
 *   B 策略，与正式 /api/chat 路由器同源避免分类漂移
 *
 * 配额门（TODOS P1，RL-4）：
 * - keyword 命中 → 免费直接返回，不查配额不记账
 * - 未命中 → 查 classify 桶（60/h）；超额 → 200 软降级
 *   { intent: "chat", confidence: 0.5, source: "fallback" }，不 429 ——
 *   debounce 预判端点报错只会在输入框旁边变噪音，这个形状等价于
 *   core 分类器 llmCall 缺省时的 fallback 输出（见 lib/ai/intent.ts）
 * - 未超额 → 记账 + 走完整 classifyIntent（LLM 兜底）
 * - 未登录 → 401（middleware 本已拦无 cookie 请求，这里补 requireUserId 语义）
 */

const RequestSchema = z.object({
  text: z.string().trim().min(1).max(500),
});

export async function POST(req: Request) {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (e) {
    if (e instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    throw e;
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_input", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  // 第一层：关键词命中 → 免费返回（与 classifyIntent 内部第一层同源）
  const kw = classifyByKeyword(parsed.data.text);
  if (kw.matched !== null) {
    return NextResponse.json({ intent: kw.intent, confidence: 1, source: "keyword" });
  }

  // 第二层：LLM 兜底前过 classify 配额；超额软降级（等价于 llmCall 缺省的 fallback）
  const limit = await checkRateLimit(userId, "classify");
  if (!limit.allowed) {
    return NextResponse.json({ intent: "chat", confidence: 0.5, source: "fallback" });
  }
  await recordRateLimitEvent(userId, "classify");

  const result = await classifyIntent(parsed.data.text);
  return NextResponse.json({
    intent: result.intent,
    confidence: result.confidence,
    source: result.source,
  });
}
