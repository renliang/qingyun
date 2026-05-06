import { describe, it, expect, beforeAll } from 'vitest';
import { Hono } from 'hono';
import { getDb } from '@occult/db/client';
import { users } from '@occult/db/schema';
import { conversationsRoute } from '../src/routes/chat/conversations.js';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for /chat/conversations (Task 22)
 *
 * 用 :memory: SQLite (vitest.setup.ts) — getDb() 自动 migrate.
 * conversations.user_id FK → users.id；测试需先 INSERT 一条 user。
 */

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/chat/conversations', conversationsRoute);
  return app;
}

const TEST_USER = `conv-test-user-${Date.now()}`;
const cookie = `qy_uid=${TEST_USER}`;

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();
  await db.insert(users).values({ id: TEST_USER, created_at: now, updated_at: now });
});

describe('Chat conversations', () => {
  it('GET returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations');
    expect(res.status).toBe(401);
  });

  it('POST returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(401);
  });

  it('POST creates new conversation with default title', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; title: string };
    expect(body.title).toBe('新对话');
    expect(body.id).toMatch(/^[\w-]+$/);
  });

  it('POST creates conversation with custom title', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '我的自定义对话' }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; title: string };
    expect(body.title).toBe('我的自定义对话');
  });

  it('POST accepts empty body (treats as {})', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: '',
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; title: string };
    expect(body.title).toBe('新对话');
  });

  it('POST returns 400 on invalid JSON body', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('请求体不是合法 JSON');
  });

  it('GET returns the created conversations in list with grouping', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations', {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{
        id: string;
        title: string;
        preview: string;
        group: string;
      }>;
      limit: number;
      offset: number;
      hasMore: boolean;
    };
    expect(body.limit).toBe(20);
    expect(body.offset).toBe(0);
    expect(body.items.length).toBeGreaterThanOrEqual(2);
    // newest first; preceding POSTs ran "now" so they should be in 'today'
    expect(body.items[0]?.group).toBe('today');
    const titles = body.items.map((i) => i.title);
    expect(titles).toContain('新对话');
    expect(titles).toContain('我的自定义对话');
  });

  it('GET respects limit param', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations?limit=1', {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: unknown[];
      limit: number;
      hasMore: boolean;
    };
    expect(body.limit).toBe(1);
    expect(body.items.length).toBe(1);
    expect(body.hasMore).toBe(true);
  });

  it('GET returns 400 for invalid limit', async () => {
    const app = buildApp();
    const res = await app.request('/chat/conversations?limit=999', {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(400);
  });
});
