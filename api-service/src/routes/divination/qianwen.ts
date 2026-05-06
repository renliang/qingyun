import { Hono } from 'hono';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { getDb } from '@occult/db/client';
import { messages, slips } from '@occult/db/schema';
import { guardTexts } from '@occult/core/safety/guard';
import { pickSlip } from '@occult/core/divination/slips';
import { serializeJson } from '@occult/db/json';
import {
  bumpConversationActivity,
  enforceRateLimit,
  jsonError,
  parseJsonBody,
  requireConversationOwned,
} from '@occult/core/chat/route-helpers';
import { requireAuth } from '../../middleware/auth.js';

/**
 * POST /divination/qianwen — 抽签 step1 & step2 (Plan A M2.B Task 28)
 *
 * 行为对齐 web/app/api/divination/qianwen/route.ts:
 *   Step 1: { conversationId, category }            → 写 slip_question_input 卡 → { step: 'question_input', card }
 *   Step 2: { conversationId, category, userQuestion } → 抽签 + 写 slip_image 卡 → { step: 'slip_drawn', card }
 *
 * - conversationId 用 .nullish()（CLAUDE.md §3.1）兼容前端首次会话显式 null
 * - 限流：DIVINATION 维度
 * - slips 表空（M3 seed 前）：返 503，前端自行 fallback
 *
 * AI 解读独立到 /api/divination/qianwen/explain（后续 task）。
 */
const VALID_CATEGORIES = [
  '综合运势',
  '事业学业',
  '财运',
  '感情姻缘',
  '人际贵人',
  '平安健康',
] as const;

const bodySchema = z.object({
  conversationId: z.string().min(1).nullish(),
  category: z.enum(VALID_CATEGORIES),
  userQuestion: z.string().trim().min(1).max(500).optional(),
});

const SLIP_DIM_MAP: Record<string, string> = {
  综合运势: '综合',
  事业学业: '事业',
  财运: '财运',
  感情姻缘: '感情',
  人际贵人: '人际',
  平安健康: '健康',
};

export const qianwenRoute = new Hono();

qianwenRoute.use('/', requireAuth);

qianwenRoute.post('/', async (c) => {
  const body = await parseJsonBody(c.req.raw, bodySchema);
  if (body.error) return body.error;
  const { conversationId, category, userQuestion } = body.data;

  const safetyFail = guardTexts({ text: userQuestion ?? '' });
  if (userQuestion && safetyFail) return safetyFail;

  const userId = c.get('userId');
  const limited = await enforceRateLimit(userId, 'divination', '抽签');
  if (limited) return limited;

  if (!conversationId) return jsonError('conversationId 必填', 400);

  const db = getDb();
  const ownedFail = await requireConversationOwned(db, conversationId, userId);
  if (ownedFail) return ownedFail;

  // ============ Step 1: 仅 category，写 slip_question_input 卡 ============
  if (!userQuestion) {
    const cardMeta = {
      ui: 'slip_question_input' as const,
      category,
      placeholder: `默念${category}相关的具体问题，写下来更准`,
    };
    const [card] = await db
      .insert(messages)
      .values({
        conversation_id: conversationId,
        role: 'assistant',
        content: `请默念${category}的具体问题`,
        intent: 'divination',
        metadata: serializeJson(cardMeta),
      })
      .returning();

    return c.json({
      step: 'question_input',
      card: {
        id: card?.id,
        role: 'assistant',
        content: `请默念${category}的具体问题`,
        metadata: serializeJson(cardMeta),
      },
    });
  }

  // ============ Step 2: 完整 input，抽签 + 写 slip_image 卡 ============
  // 写 user message（用户提交的问题）
  await db.insert(messages).values({
    conversation_id: conversationId,
    role: 'user',
    content: userQuestion,
    intent: 'divination',
  });

  // seed = userId + date + category + question 让同一用户当天同问题同结果（仪式感）
  const today = new Date().toISOString().slice(0, 10);
  const seed = `${userId}:${today}:${category}:${userQuestion}`;
  const pick = pickSlip({ seed, max: 100 });

  // 查 slip 详情（slips 表 M3 才 seed 100 签）
  const [slip] = await db.select().from(slips).where(eq(slips.number, pick.number)).limit(1);

  if (!slip) {
    return jsonError(`第 ${pick.number} 签数据未就绪（M3 seed 后可用）`, 503);
  }

  // 解析 category_readings JSON
  let reading = slip.default_reading;
  let allReadings: Record<string, string> = {};
  try {
    allReadings = JSON.parse(slip.category_readings) as Record<string, string>;
    reading = allReadings[category] ?? slip.default_reading;
  } catch {
    /* JSON 坏的话 fallback default_reading；allReadings 保持空 */
  }

  // 把长 key 映射成 6 字 tab key
  const readings: Record<string, string> = {};
  for (const [k, v] of Object.entries(allReadings)) {
    const short = SLIP_DIM_MAP[k] ?? k;
    if (typeof v === 'string' && v.trim()) readings[short] = v;
  }

  // 拆 poem 4 句
  const poemLines = slip.poem
    .split(/[\n，。！？]+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 4);

  const cardMeta = {
    ui: 'slip_image' as const,
    slipNumber: slip.number,
    level: slip.level,
    title: slip.title,
    poemLines,
    imageUrl: `/api/divination/slip-image/${slip.number}`,
    category,
    reading,
    readings,
  };

  const [card] = await db
    .insert(messages)
    .values({
      conversation_id: conversationId,
      role: 'assistant',
      content: `第 ${slip.number} 签 · ${slip.title}`,
      intent: 'divination',
      metadata: serializeJson(cardMeta),
    })
    .returning();

  await bumpConversationActivity(db, conversationId, 'divination');

  return c.json({
    step: 'slip_drawn',
    card: {
      id: card?.id,
      role: 'assistant',
      content: `第 ${slip.number} 签 · ${slip.title}`,
      metadata: serializeJson(cardMeta),
    },
  });
});
