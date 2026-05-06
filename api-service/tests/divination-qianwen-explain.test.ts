import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { Hono } from 'hono';
import { getDb } from '@occult/db/client';
import { users, conversations, messages } from '@occult/db/schema';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for POST /divination/qianwen/explain (Plan A M2.B Task 29) — SSE port.
 *
 * 验证项：
 *   1. 401 无 cookie
 *   2. 400 messageId 缺失（zod 校验）
 *   3. 404 messageId 不存在
 *   4. 400 源消息无 slip_image metadata
 *   5. 404 cross-user — 源消息属于别的用户
 *   6. 200 SSE — meta/token/card/done + slip_report
 *   7. 200 幂等 — 已存在 slip_report 直接返回 JSON
 *
 * AI 调用通过 vi.mock('@occult/core/ai/client') 替换为 fake stream，
 * 避开真实 gateway / env 依赖。
 */

vi.mock('@occult/core/ai/client', () => ({
  chat: vi.fn(async () => ({
    textStream: (async function* () {
      yield '此签静中有动，';
      yield '宜守不宜进；';
      yield '近日多自省。';
    })(),
    usage: Promise.resolve({ totalTokens: 90 }),
  })),
}));

const { qianwenExplainRoute } = await import(
  '../src/routes/divination/qianwen/explain.js'
);

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/divination/qianwen/explain', qianwenExplainRoute);
  return app;
}

const TEST_UID = `qwexp-test-${Date.now()}`;
const OTHER_UID = `qwexp-other-${Date.now()}`;
const cookie = `qy_uid=${TEST_UID}`;

let CONV_ID = '';
let OTHER_CONV_ID = '';
let SLIP_MSG_ID = '';
let OTHER_SLIP_MSG_ID = '';
let BAD_META_MSG_ID = '';
let IDEMPOTENT_SLIP_MSG_ID = '';

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();

  await db.insert(users).values({ id: TEST_UID, created_at: now, updated_at: now });
  await db.insert(users).values({ id: OTHER_UID, created_at: now, updated_at: now });

  CONV_ID = `conv-qwexp-${Date.now()}`;
  OTHER_CONV_ID = `conv-qwexp-other-${Date.now()}`;

  await db.insert(conversations).values({
    id: CONV_ID,
    user_id: TEST_UID,
    title: 'qianwen explain test',
    last_message_at: now,
  });
  await db.insert(conversations).values({
    id: OTHER_CONV_ID,
    user_id: OTHER_UID,
    title: '别人的会话',
    last_message_at: now,
  });

  // 当前用户的 slip_image 消息（合法解签源）
  SLIP_MSG_ID = `msg-slip-${Date.now()}`;
  const slipMeta = {
    ui: 'slip_image',
    slipNumber: 7,
    level: '中吉',
    title: '风云际会',
    poemLines: ['静中有动', '动中有静', '宜守不宜进', '近日多自省'],
    category: '综合运势',
    reading: '当前宜稳。',
  };
  await db.insert(messages).values({
    id: SLIP_MSG_ID,
    conversation_id: CONV_ID,
    role: 'assistant',
    content: '第 7 签 · 风云际会',
    intent: 'divination',
    metadata: JSON.stringify(slipMeta),
  });

  // 别人的 slip_image 消息（cross-user 测试）
  OTHER_SLIP_MSG_ID = `msg-slip-other-${Date.now()}`;
  await db.insert(messages).values({
    id: OTHER_SLIP_MSG_ID,
    conversation_id: OTHER_CONV_ID,
    role: 'assistant',
    content: '第 12 签 · 别人的',
    intent: 'divination',
    metadata: JSON.stringify({ ...slipMeta, slipNumber: 12 }),
  });

  // 当前用户的消息但 metadata 不是 slip_image（400 测试）
  BAD_META_MSG_ID = `msg-bad-${Date.now()}`;
  await db.insert(messages).values({
    id: BAD_META_MSG_ID,
    conversation_id: CONV_ID,
    role: 'assistant',
    content: '其它卡',
    intent: 'divination',
    metadata: JSON.stringify({ ui: 'something_else' }),
  });

  // 幂等测试用：另一个 slip_image + 已有 slip_report 引用它
  IDEMPOTENT_SLIP_MSG_ID = `msg-slip-idem-${Date.now()}`;
  await db.insert(messages).values({
    id: IDEMPOTENT_SLIP_MSG_ID,
    conversation_id: CONV_ID,
    role: 'assistant',
    content: '第 33 签 · 已解读',
    intent: 'divination',
    metadata: JSON.stringify({ ...slipMeta, slipNumber: 33 }),
  });
  await db.insert(messages).values({
    id: `msg-report-existing-${Date.now()}`,
    conversation_id: CONV_ID,
    role: 'assistant',
    content: '旧的 AI 解读',
    intent: 'divination',
    metadata: JSON.stringify({
      ui: 'slip_report',
      slipNumber: 33,
      sourceMessageId: IDEMPOTENT_SLIP_MSG_ID,
      aiInterpretation: '旧的 AI 解读',
    }),
  });
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /divination/qianwen/explain', () => {
  it('returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: SLIP_MSG_ID }),
    });
    expect(res.status).toBe(401);
  });

  it('returns 400 when messageId is missing (zod)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen/explain', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it('returns 404 when messageId does not exist', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen/explain', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: 'nonexistent-msg-id' }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('消息');
  });

  it('returns 400 when source message has no slip_image metadata', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen/explain', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: BAD_META_MSG_ID }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('slip_image');
  });

  it('returns 404 when source message belongs to another user', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen/explain', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: OTHER_SLIP_MSG_ID }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('消息');
  });

  it('streams SSE on valid messageId (meta/token/card/done + slip_report)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen/explain', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: SLIP_MSG_ID }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const text = await res.text();
    expect(text).toContain('event: meta');
    expect(text).toContain('event: token');
    expect(text).toContain('event: card');
    expect(text).toContain('event: done');
    expect(text).toContain('slip_report');
    expect(text).toContain('"source":"explain"');
  });

  it('returns idempotent JSON when slip_report already exists for same sourceMessageId', async () => {
    const app = buildApp();
    const res = await app.request('/divination/qianwen/explain', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: IDEMPOTENT_SLIP_MSG_ID }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).not.toMatch(/text\/event-stream/);
    const body = (await res.json()) as {
      idempotent: boolean;
      card: { id?: string; role: string; content: string; metadata: string };
    };
    expect(body.idempotent).toBe(true);
    expect(body.card.role).toBe('assistant');
    expect(body.card.content).toBe('旧的 AI 解读');
    expect(body.card.metadata).toContain('slip_report');
  });
});
