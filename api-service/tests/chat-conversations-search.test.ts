import { describe, it, expect, beforeAll } from 'vitest';
import { Hono } from 'hono';
import { getDb } from '@occult/db/client';
import { users } from '@occult/db/schema';
import { searchRoute } from '../src/routes/chat/conversations/search.js';
import { conversationsRoute } from '../src/routes/chat/conversations.js';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for /chat/conversations/search (Task 23)
 *
 * 用 :memory: SQLite (vitest.setup.ts) — getDb() 自动 migrate；
 * messages_fts 虚表 + triggers 由 0000_init.sql 创建，可直接走 FTS5。
 */

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  // search 必须在 conversations 之前 mount，避免 prefix 冲突
  app.route('/chat/conversations/search', searchRoute);
  app.route('/chat/conversations', conversationsRoute);
  return app;
}

const TEST_USER = `search-test-user-${Date.now()}`;
const cookie = `qy_uid=${TEST_USER}`;
const CONV_ID = `search-conv-${Date.now()}`;

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();
  await db.insert(users).values({ id: TEST_USER, created_at: now, updated_at: now });

  // Seed conversation + message via raw SQL (避免依赖 schema column 名变化)
  db.$client
    .prepare(
      'INSERT INTO conversations (id, user_id, title, last_message_at, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(CONV_ID, TEST_USER, '搜索测试对话', now, now);
  db.$client
    .prepare(
      'INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(`msg-${Date.now()}`, CONV_ID, 'user', '我想看看八字命盘的解读', now);
});

describe('GET /chat/conversations/search', () => {
  it('returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations/search?q=test');
    expect(res.status).toBe(401);
  });

  it('returns 400 when q is empty', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations/search?q=', {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 when q is 1 char', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations/search?q=a', {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 when q is too long (>60)', async () => {
    const app = buildApp();
    const res = await app.request(
      `/chat/conversations/search?q=${'x'.repeat(80)}`,
      { headers: { Cookie: cookie } },
    );
    expect(res.status).toBe(400);
  });

  it('returns empty list when no matches (LIKE path, 2-char q)', async () => {
    const app = buildApp();
    const res = await app.request(`/chat/conversations/search?q=${encodeURIComponent('zz')}`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[]; count: number; q: string };
    expect(body.items).toEqual([]);
    expect(body.count).toBe(0);
    expect(body.q).toBe('zz');
  });

  it('LIKE path (2-char q) finds match in seeded message', async () => {
    const app = buildApp();
    const res = await app.request(
      `/chat/conversations/search?q=${encodeURIComponent('八字')}`,
      { headers: { Cookie: cookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{ id: string; title: string; snippet: string; lastMessageAt: string | null }>;
      count: number;
    };
    expect(body.count).toBeGreaterThanOrEqual(1);
    expect(body.items[0]?.id).toBe(CONV_ID);
    expect(body.items[0]?.title).toBe('搜索测试对话');
    expect(body.items[0]?.snippet).toContain('八字');
  });

  it('FTS5 path (3+ char q) finds match in seeded message', async () => {
    const app = buildApp();
    const res = await app.request(
      `/chat/conversations/search?q=${encodeURIComponent('八字命')}`,
      { headers: { Cookie: cookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{ id: string; snippet: string }>;
      count: number;
    };
    expect(body.count).toBeGreaterThanOrEqual(1);
    expect(body.items[0]?.id).toBe(CONV_ID);
    // snippet() 用 <b></b> 包住命中词
    expect(body.items[0]?.snippet).toContain('<b>');
  });

  it('FTS5 path returns 400 on invalid query (special chars)', async () => {
    const app = buildApp();
    // 未配对的括号会触发 FTS5 syntax error
    const res = await app.request(
      `/chat/conversations/search?q=${encodeURIComponent('(((')}`,
      { headers: { Cookie: cookie } },
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('搜索关键词非法');
  });

  it('does not leak conversations from other users', async () => {
    // 另一个用户 + 私有对话
    const db = getDb();
    const otherUser = `other-user-${Date.now()}`;
    const otherConv = `other-conv-${Date.now()}`;
    const now = new Date().toISOString();
    await db.insert(users).values({ id: otherUser, created_at: now, updated_at: now });
    db.$client
      .prepare(
        'INSERT INTO conversations (id, user_id, title, last_message_at, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(otherConv, otherUser, '别人的八字命盘', now, now);
    db.$client
      .prepare(
        'INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(`other-msg-${Date.now()}`, otherConv, 'user', '别人的八字命盘解读', now);

    const app = buildApp();
    const res = await app.request(
      `/chat/conversations/search?q=${encodeURIComponent('八字命')}`,
      { headers: { Cookie: cookie } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ id: string }>; count: number };
    const ids = body.items.map((i) => i.id);
    expect(ids).not.toContain(otherConv);
  });
});
