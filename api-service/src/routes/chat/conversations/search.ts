import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '@occult/db/client';
import { requireAuth } from '../../../middleware/auth.js';

/**
 * GET /chat/conversations/search?q=... — 历史对话全文搜索（M2.B Task 23）
 *
 * 行为对齐 web/app/api/chat/conversations/search/route.ts：
 *   - 401: 无 qy_uid cookie（requireAuth 兜底）
 *   - 400: q 长度 < 2 或 > 60，或 SQL 抛错（FTS5 query 含特殊字符）
 *   - 200: { items, q, count }
 *
 * 双路 SQL：
 *   - q.length >= 3 → FTS5 (messages_fts MATCH ?) + snippet()
 *   - q.length === 2 → LIKE 兜底（FTS5 trigram 至少 3 字符）
 *
 * 注意：用 raw SQL 走 db.$client.prepare(...).all(...)，因为 FTS5 / snippet()
 * 在 drizzle ORM 里没干净表达，且业务上是只读查询。
 */

const querySchema = z.object({
  q: z.string().trim().min(2).max(60),
});

interface SearchHit {
  id: string;
  title: string;
  last_message_at: string | null;
  snippet: string | null;
}

export const searchRoute = new Hono();

searchRoute.use('/', requireAuth);

searchRoute.get('/', (c) => {
  const userId = c.get('userId');
  const parsed = querySchema.safeParse({ q: c.req.query('q') ?? '' });
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message ?? '请输入 2 字以上关键词' },
      400,
    );
  }
  const { q } = parsed.data;

  const db = getDb();

  const useFts = q.length >= 3;
  const sql = useFts
    ? `
    SELECT DISTINCT
      c.id AS id, c.title AS title, c.last_message_at AS last_message_at,
      snippet(messages_fts, 0, '<b>', '</b>', '...', 8) AS snippet
    FROM conversations c
    JOIN messages m ON m.conversation_id = c.id
    JOIN messages_fts ON messages_fts.rowid = m.rowid
    WHERE c.user_id = ? AND messages_fts MATCH ?
    ORDER BY c.last_message_at DESC
    LIMIT 20
  `
    : `
    SELECT DISTINCT
      c.id AS id, c.title AS title, c.last_message_at AS last_message_at,
      substr(m.content, max(1, instr(m.content, ?) - 8), 64) AS snippet
    FROM conversations c
    JOIN messages m ON m.conversation_id = c.id
    WHERE c.user_id = ? AND (m.content LIKE ? OR c.title LIKE ?)
    ORDER BY c.last_message_at DESC
    LIMIT 20
  `;

  let hits: SearchHit[];
  try {
    if (useFts) {
      hits = db.$client.prepare(sql).all(userId, q) as SearchHit[];
    } else {
      const like = `%${q}%`;
      hits = db.$client.prepare(sql).all(q, userId, like, like) as SearchHit[];
    }
  } catch (e) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('search 失败', e);
    }
    return c.json({ error: '搜索关键词非法（含特殊字符）' }, 400);
  }

  return c.json({
    items: hits.map((h) => ({
      id: h.id,
      title: h.title,
      lastMessageAt: h.last_message_at,
      snippet: h.snippet ?? '',
    })),
    q,
    count: hits.length,
  });
});
