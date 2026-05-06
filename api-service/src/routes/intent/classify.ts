import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { classifyIntent } from '@occult/core/ai/intent-classifier';

/**
 * POST /intent/classify
 *
 * Public (no auth). Front-end debounces user input and pre-classifies intent
 * (chat / divination / dream / bazi / meihua) so it can route to the right
 * handler before the user actually submits.
 *
 * 行为对齐 web/app/api/intent/classify/route.ts：
 *   - 400 invalid_json: 请求体不是合法 JSON（这里由 zValidator 兜底成 invalid_input）
 *   - 400 invalid_input: 输入不符合 schema（trim().min(1).max(500)）
 *   - 200: { intent, confidence, source } — source 是 'keyword' | 'llm' | 'fallback'
 *
 * 注意 error code 用 invalid_input（与原 Next 路由一致），不是 zValidator 默认的 validation。
 */
const RequestSchema = z.object({
  text: z.string().trim().min(1).max(500),
});

export const classifyRoute = new Hono();

classifyRoute.post(
  '/',
  zValidator('json', RequestSchema, (result, c) =>
    result.success
      ? undefined
      : c.json({ error: 'invalid_input', issues: result.error.issues }, 400),
  ),
  async (c) => {
    const { text } = c.req.valid('json');
    const result = await classifyIntent(text);
    return c.json({
      intent: result.intent,
      confidence: result.confidence,
      source: result.source,
    });
  },
);
