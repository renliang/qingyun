import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { Hono } from 'hono';
import { getDb } from '@occult/db/client';
import { users, conversations } from '@occult/db/schema';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for POST /divination/dream (Plan A M2.B Task 30) — first SSE port.
 *
 * 验证项：
 *   1. 401 无 cookie
 *   2. 400 conversationId 缺失
 *   3. 400 mode 不在 fast/precise（zod discriminatedUnion 校验失败）
 *   4. 400 hard 安全词命中（mode=fast）
 *   5. 404 cross-user 别人的 conversation
 *   6. 200 mode=fast → SSE meta/token/card/done + dream_result_fast
 *   7. 200 mode=precise → SSE 流 + dream_result_precise + threeViews
 *
 * AI 调用通过 vi.mock('@occult/core/ai/client') 替换为 fake stream，
 * 避开真实 gateway / env 依赖。
 */

vi.mock('@occult/core/ai/client', () => ({
  chat: vi.fn(async () => ({
    textStream: (async function* () {
      yield '[心理视角] 焦虑投射；';
      yield '[周公解梦] 一夜安寝；';
      yield '[现代实用建议] 多休息。';
    })(),
    usage: Promise.resolve({ totalTokens: 80 }),
  })),
}));

// Lazy-load route after mocks installed (vi.mock is hoisted but be explicit).
const { dreamRoute } = await import('../src/routes/divination/dream.js');

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/divination/dream', dreamRoute);
  return app;
}

const TEST_UID = `dream-test-${Date.now()}`;
const OTHER_UID = `dream-other-${Date.now()}`;
const cookie = `qy_uid=${TEST_UID}`;

let CONV_ID = '';
let OTHER_CONV_ID = '';

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();

  await db.insert(users).values({ id: TEST_UID, created_at: now, updated_at: now });
  await db.insert(users).values({ id: OTHER_UID, created_at: now, updated_at: now });

  CONV_ID = `conv-dr-${Date.now()}`;
  OTHER_CONV_ID = `conv-dr-other-${Date.now()}`;

  await db.insert(conversations).values({
    id: CONV_ID,
    user_id: TEST_UID,
    title: 'dream test',
    last_message_at: now,
  });
  await db.insert(conversations).values({
    id: OTHER_CONV_ID,
    user_id: OTHER_UID,
    title: '别人的会话',
    last_message_at: now,
  });
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /divination/dream', () => {
  it('returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/divination/dream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID, mode: 'fast', dream: '梦到山' }),
    });
    expect(res.status).toBe(401);
  });

  it('returns 400 when conversationId is missing', async () => {
    const app = buildApp();
    const res = await app.request('/divination/dream', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'fast', dream: '梦到山' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('conversationId');
  });

  it('returns 400 for invalid mode (discriminatedUnion fails)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/dream', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID, mode: 'weird', dream: 'x' }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 when safety guard hits hard term', async () => {
    const app = buildApp();
    const res = await app.request('/divination/dream', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        mode: 'fast',
        // "毒品" 是 HARD_DENY 词，guardTexts 直接 400
        dream: '我梦到了毒品交易',
      }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 404 when conversation belongs to another user', async () => {
    const app = buildApp();
    const res = await app.request('/divination/dream', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: OTHER_CONV_ID,
        mode: 'fast',
        dream: '梦到山',
      }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('会话不存在');
  });

  it('streams SSE on mode=fast (meta/token/card/done + dream_result_fast)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/dream', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        mode: 'fast',
        dream: '梦到山顶',
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const text = await res.text();
    expect(text).toContain('event: meta');
    expect(text).toContain('event: token');
    expect(text).toContain('event: card');
    expect(text).toContain('event: done');
    expect(text).toContain('dream_result_fast');
    expect(text).toContain('"mode":"fast"');
  });

  it('streams SSE on mode=precise (dream_result_precise + threeViews)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/dream', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        mode: 'precise',
        core: '梦见考试',
        emotion: '紧张',
        reality: '下周面试',
        special: '数字 7',
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const text = await res.text();
    expect(text).toContain('dream_result_precise');
    expect(text).toContain('threeViews');
    expect(text).toContain('"mode":"precise"');
  });
});
