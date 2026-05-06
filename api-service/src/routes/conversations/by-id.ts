import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@occult/db/client';
import { conversations } from '@occult/db/schema';
import { requireAuth } from '../../middleware/auth.js';

/**
 * /conversations/:id — 删除指定会话（M2.B Task 25）
 *
 * 行为对齐 web/app/api/conversations/[id]/route.ts：
 *   - 401: 无 qy_uid cookie（requireAuth 中间件兜底）
 *   - 400: 缺少 id（Hono 路由匹配 `:id` 时必非空，仅作为防御性兜底，与原实现保持一致）
 *   - 404: 会话不存在或 user_id 不匹配（不区分以避免泄漏存在性）
 *   - 200: { ok: true }；schema CASCADE 自动删除关联 messages / divination_records
 */

export const conversationsByIdRoute = new Hono();

conversationsByIdRoute.use('/:id', requireAuth);

conversationsByIdRoute.delete('/:id', async (c) => {
  const id = c.req.param('id');
  if (!id) {
    return c.json({ error: '缺少会话 id' }, 400);
  }

  const userId = c.get('userId');
  const db = getDb();

  const owned = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.user_id, userId)))
    .limit(1);

  if (!owned[0]) {
    return c.json({ error: '会话不存在或无权操作' }, 404);
  }

  await db.delete(conversations).where(eq(conversations.id, id));

  return c.json({ ok: true });
});
