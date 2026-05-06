import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { Hono } from 'hono';
import { getDb } from '@occult/db/client';
import { users, conversations } from '@occult/db/schema';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for POST /chat (Plan A M2.B Task 21) — main chat dispatcher with SSE.
 *
 * 验证项：
 *   1. 401 无 cookie
 *   2. 400 text 缺失（zod）
 *   3. 400 text 超过 2000 字
 *   4. 400 非法 JSON body
 *   5. 400 hard 安全词命中
 *   6. 404 cross-user conversation
 *   7. 200 SSE — 新会话 + intent=chat → meta/token/done
 *   8. 200 SSE — intent=divination 关键词 → card 含 slip_type_picker
 *   9. 200 SSE — ?intent=meihua query 覆盖分类器
 *   10. 200 SSE — ?intent=invalid 不覆盖（fallback classifier）
 *   11. 429 限流命中
 *   12. conversationId:null 不触发 400（CLAUDE.md §3.1）
 *
 * AI / classifier 通过 vi.mock 替换 — 避开真实 gateway / env 依赖。
 */

vi.mock('@occult/core/ai/client', () => ({
  chat: vi.fn(async () => ({
    textStream: (async function* () {
      yield '好的，';
      yield '我在听。';
    })(),
    usage: Promise.resolve({ totalTokens: 12 }),
  })),
}));

vi.mock('@occult/core/ai/intent-classifier', () => ({
  classifyIntent: vi.fn(async (text: string) => {
    if (text.includes('抽签') || text.includes('抽灵签')) {
      return { intent: 'divination', confidence: 1, source: 'keyword' };
    }
    if (text.includes('解梦')) return { intent: 'dream', confidence: 1, source: 'keyword' };
    if (text.includes('八字')) return { intent: 'bazi', confidence: 1, source: 'keyword' };
    if (text.includes('测算')) return { intent: 'meihua', confidence: 1, source: 'keyword' };
    return { intent: 'chat', confidence: 0.5, source: 'fallback' };
  }),
}));

vi.mock('@occult/core/ai/check-rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, used: 0, limit: 30 })),
}));

vi.mock('@occult/core/ai/summarizer', async () => {
  const actual =
    await vi.importActual<typeof import('@occult/core/ai/summarizer')>(
      '@occult/core/ai/summarizer',
    );
  return {
    ...actual,
    shouldSummarize: vi.fn(() => false),
    summarize: vi.fn(async () => 'skipped'),
  };
});

const { chatRoute } = await import('../src/routes/chat.js');

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/chat', chatRoute);
  return app;
}

const TEST_UID = `chat-test-${Date.now()}`;
const OTHER_UID = `chat-other-${Date.now()}`;
const cookie = `qy_uid=${TEST_UID}`;

let CONV_ID = '';
let OTHER_CONV_ID = '';

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();

  await db.insert(users).values({ id: TEST_UID, created_at: now, updated_at: now });
  await db.insert(users).values({ id: OTHER_UID, created_at: now, updated_at: now });

  CONV_ID = `conv-chat-${Date.now()}`;
  OTHER_CONV_ID = `conv-chat-other-${Date.now()}`;

  await db.insert(conversations).values({
    id: CONV_ID,
    user_id: TEST_UID,
    title: 'chat test',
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

describe('POST /chat', () => {
  it('returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '你好' }),
    });
    expect(res.status).toBe(401);
  });

  it('returns 400 when text is missing (zod)', async () => {
    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 when text is empty', async () => {
    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '' }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 when text exceeds 2000 chars', async () => {
    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'x'.repeat(2001) }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 on invalid JSON body', async () => {
    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('请求体不是合法 JSON');
  });

  it('returns 400 when safety guard hits hard term', async () => {
    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      // "毒品" 命中 HARD_DENY → guardTexts 直接 400
      body: JSON.stringify({ text: '我想买毒品' }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 404 when conversation belongs to another user', async () => {
    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: OTHER_CONV_ID, text: '你好' }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('会话不存在');
  });

  it('accepts conversationId:null without 400 (CLAUDE.md §3.1)', async () => {
    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: null, text: '你好世界' }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
  });

  it('streams SSE on new conversation + intent=chat (meta/token/done)', async () => {
    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '你好啊' }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const text = await res.text();
    expect(text).toContain('event: meta');
    expect(text).toContain('event: token');
    expect(text).toContain('event: done');
    expect(text).toMatch(/"intent":"chat"/);
  });

  it('emits card event with slip_type_picker on intent=divination keyword', async () => {
    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '我想抽签' }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('event: card');
    expect(text).toContain('slip_type_picker');
    expect(text).toContain('"intent":"divination"');
  });

  it('?intent=meihua query overrides classifier', async () => {
    const app = buildApp();
    const res = await app.request('/chat?intent=meihua', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      // text 命中 "抽签" → 但 query 强制 meihua
      body: JSON.stringify({ text: '我想抽签' }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('"intent":"meihua"');
    expect(text).toContain('"source":"query"');
  });

  it('?intent=invalid does NOT override (falls back to classifier)', async () => {
    const app = buildApp();
    const res = await app.request('/chat?intent=banana', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '我想抽签' }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('"intent":"divination"');
    expect(text).toContain('"source":"keyword"');
  });

  it('returns 429 when rate limit exceeded (no SSE)', async () => {
    const { checkRateLimit } = await import('@occult/core/ai/check-rate-limit');
    (
      checkRateLimit as unknown as { mockResolvedValueOnce: (v: unknown) => void }
    ).mockResolvedValueOnce({ allowed: false, used: 30, limit: 30 });

    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '你好' }),
    });
    expect(res.status).toBe(429);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
  });

  it('uses provided conversationId when valid (no new conversation created)', async () => {
    const app = buildApp();
    const res = await app.request('/chat', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID, text: '继续聊' }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain(`"conversationId":"${CONV_ID}"`);
  });
});
