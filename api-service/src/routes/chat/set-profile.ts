import { Hono } from 'hono';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@occult/db/client';
import { conversations, profiles } from '@occult/db/schema';
import { requireAuth } from '../../middleware/auth.js';

/**
 * POST /chat/set-profile — 把现有会话切换到另一个 profile（M2.B Task 24）
 *
 * 行为对齐 web/app/api/chat/set-profile/route.ts：
 *   - 401: 无 qy_uid cookie（requireAuth 兜底）
 *   - 400: body 不是合法 JSON / conversationId / profileId 缺失或为空
 *   - 404: 会话不存在 OR 会话不属于当前用户 OR 档案不存在 OR 档案不属于当前用户
 *   - 200: { ok: true, conversationId, profileId }
 *
 * 关键：两次 ownership 检查（conv.user_id == userId, profile.user_id == userId），
 * 保证不能跨用户改 profile_id。
 */

const bodySchema = z.object({
  conversationId: z.string().min(1),
  profileId: z.string().min(1),
});

export const setProfileRoute = new Hono();

setProfileRoute.use('/', requireAuth);

setProfileRoute.post('/', async (c) => {
  const userId = c.get('userId');

  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: '请求体不是合法 JSON' }, 400);
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? '校验失败' }, 400);
  }
  const { conversationId, profileId } = parsed.data;

  const db = getDb();

  const [conv] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.user_id, userId)))
    .limit(1);
  if (!conv) return c.json({ error: '会话不存在' }, 404);

  const [prof] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(and(eq(profiles.id, profileId), eq(profiles.user_id, userId)))
    .limit(1);
  if (!prof) return c.json({ error: '档案不存在或无权限' }, 404);

  await db
    .update(conversations)
    .set({ profile_id: profileId })
    .where(eq(conversations.id, conversationId));

  return c.json({ ok: true, conversationId, profileId });
});
