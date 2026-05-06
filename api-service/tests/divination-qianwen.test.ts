import { describe, it, expect, beforeAll } from 'vitest';
import { Hono } from 'hono';
import { getDb } from '@occult/db/client';
import { users, conversations } from '@occult/db/schema';
import { qianwenRoute } from '../src/routes/divination/qianwen.js';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for POST /divination/qianwen (Plan A M2.B Task 28)
 *
 * 验证项：
 *   1. 401 无 cookie
 *   2. 400 conversationId 缺失
 *   3. 400 category 不在 enum
 *   4. 200 step 1 — 仅 category，写 slip_question_input 卡
 *   5. 200 step 2 — :memory: DB 已自动 seed 100 签（packages/db/src/seed.ts ensureSeeded），
 *                   抽签命中真实 slip，返 step: 'slip_drawn'
 *   6. 404 cross-user — 别人的 conversation
 */

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/divination/qianwen', qianwenRoute);
  return app;
}

const TEST_UID = `qianwen-test-${Date.now()}`;
const OTHER_UID = `qianwen-other-${Date.now()}`;
const cookie = `qy_uid=${TEST_UID}`;

let CONV_ID = '';
let OTHER_CONV_ID = '';

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();

  await db.insert(users).values({ id: TEST_UID, created_at: now, updated_at: now });
  await db.insert(users).values({ id: OTHER_UID, created_at: now, updated_at: now });

  CONV_ID = `conv-qw-${Date.now()}`;
  OTHER_CONV_ID = `conv-qw-other-${Date.now()}`;

  await db.insert(conversations).values({
    id: CONV_ID,
    user_id: TEST_UID,
    title: 'qianwen test',
    last_message_at: now,
  });
  await db.insert(conversations).values({
    id: OTHER_CONV_ID,
    user_id: OTHER_UID,
    title: '别人的会话',
    last_message_at: now,
  });
});

describe('POST /divination/qianwen', () => {
  it('returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID, category: '综合运势' }),
    });
    expect(res.status).toBe(401);
  });

  it('returns 400 when conversationId is missing', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: '综合运势' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('conversationId');
  });

  it('returns 400 for invalid category', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID, category: 'invalid-cat' }),
    });
    expect(res.status).toBe(400);
  });

  it('returns step=question_input on step 1 (no userQuestion)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID, category: '综合运势' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      step: string;
      card: { id?: number; role: string; content: string; metadata: string };
    };
    expect(body.step).toBe('question_input');
    expect(body.card.role).toBe('assistant');
    expect(body.card.content).toContain('综合运势');
    expect(body.card.metadata).toContain('slip_question_input');
  });

  it('returns step=slip_drawn on step 2 with userQuestion (slips auto-seeded)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        category: '综合运势',
        userQuestion: '我今天会顺利吗',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      step: string;
      card: { id?: number; role: string; content: string; metadata: string };
    };
    expect(body.step).toBe('slip_drawn');
    expect(body.card.role).toBe('assistant');
    expect(body.card.content).toMatch(/^第 \d+ 签 · /);
    expect(body.card.metadata).toContain('slip_image');
  });

  it('returns 404 when conversation belongs to another user (cross-user safety)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: OTHER_CONV_ID, category: '综合运势' }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('会话不存在');
  });
});
