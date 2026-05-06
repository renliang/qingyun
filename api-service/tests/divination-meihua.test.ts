import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { Hono } from 'hono';
import { getDb } from '@occult/db/client';
import { users, conversations, profiles } from '@occult/db/schema';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for POST /divination/meihua (Plan A M2.B Task 27)
 *
 * 验证项：
 *   1. 401 无 cookie
 *   2. 400 conversationId 缺失
 *   3. 400 安全词命中（userQuestion 字段）
 *   4. 404 cross-user 别人的 conversation
 *   5. 200 Branch A — 无 profile → quick_form_needed 卡（bazi_quick_form ui）
 *   6. 200 Branch A — 1 个 profile → number_input 卡（fast-path）
 *   7. 200 Branch B — profileId 无 numbers → number_input 卡
 *   8. 404 Branch B — profileId 不存在 / cross-user
 *   9. 200 Branch C — profileId + numbers → SSE meta/progress/token/card/done + meihua_result
 *
 * AI 调用通过 vi.mock('@occult/core/ai/client') 替换为 fake stream，
 * 避开真实 gateway / env 依赖。
 */

vi.mock('@occult/core/ai/client', () => ({
  chat: vi.fn(async () => ({
    textStream: (async function* () {
      yield '【梅花卦象】';
      yield '体卦为离，用卦为坎，';
      yield '水火既济，';
      yield '宜稳中求进。';
    })(),
    usage: Promise.resolve({ totalTokens: 80 }),
  })),
}));

const { meihuaRoute } = await import('../src/routes/divination/meihua.js');

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/divination/meihua', meihuaRoute);
  return app;
}

const TEST_UID = `meihua-test-${Date.now()}`;
const NOPROF_UID = `meihua-noprof-${Date.now()}`;
const OTHER_UID = `meihua-other-${Date.now()}`;
const cookie = `qy_uid=${TEST_UID}`;
const noProfileCookie = `qy_uid=${NOPROF_UID}`;

let CONV_ID = '';
let NOPROF_CONV_ID = '';
let OTHER_CONV_ID = '';
let PROFILE_ID = '';
let OTHER_PROFILE_ID = '';

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();

  await db.insert(users).values([
    { id: TEST_UID, created_at: now, updated_at: now },
    { id: NOPROF_UID, created_at: now, updated_at: now },
    { id: OTHER_UID, created_at: now, updated_at: now },
  ]);

  CONV_ID = `conv-mh-${Date.now()}`;
  NOPROF_CONV_ID = `conv-mh-noprof-${Date.now()}`;
  OTHER_CONV_ID = `conv-mh-other-${Date.now()}`;

  await db.insert(conversations).values([
    { id: CONV_ID, user_id: TEST_UID, title: 'meihua test', last_message_at: now },
    {
      id: NOPROF_CONV_ID,
      user_id: NOPROF_UID,
      title: 'meihua noprof test',
      last_message_at: now,
    },
    {
      id: OTHER_CONV_ID,
      user_id: OTHER_UID,
      title: '别人的会话',
      last_message_at: now,
    },
  ]);

  PROFILE_ID = `prof-mh-${Date.now()}`;
  OTHER_PROFILE_ID = `prof-mh-other-${Date.now()}`;

  await db.insert(profiles).values([
    {
      id: PROFILE_ID,
      user_id: TEST_UID,
      is_default: true,
      nickname: '我自己',
      gender: 'male',
      birth_date: '1995-03-22',
      birth_time: '09:00',
      birth_calendar: 'solar',
      birth_place: '上海',
      created_at: now,
      updated_at: now,
    },
    {
      id: OTHER_PROFILE_ID,
      user_id: OTHER_UID,
      is_default: true,
      nickname: '别人',
      gender: 'female',
      birth_date: '1990-06-15',
      birth_time: '14:30',
      birth_calendar: 'solar',
      birth_place: '北京',
      created_at: now,
      updated_at: now,
    },
  ]);
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /divination/meihua', () => {
  it('returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/divination/meihua', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID }),
    });
    expect(res.status).toBe(401);
  });

  it('returns 400 when conversationId is missing', async () => {
    const app = buildApp();
    const res = await app.request('/divination/meihua', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('conversationId');
  });

  it('returns 400 when safety guard hits (userQuestion)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/meihua', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        profileId: PROFILE_ID,
        numbers: [12, 34, 56],
        // "毒品" 是 HARD_DENY 词
        userQuestion: '毒品交易',
      }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 404 when conversation belongs to another user', async () => {
    const app = buildApp();
    const res = await app.request('/divination/meihua', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: OTHER_CONV_ID }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('会话不存在');
  });

  it('Branch A no-profile → returns quick_form_needed card', async () => {
    const app = buildApp();
    const res = await app.request('/divination/meihua', {
      method: 'POST',
      headers: { Cookie: noProfileCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: NOPROF_CONV_ID }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      step: string;
      card: { metadata: string };
    };
    expect(body.step).toBe('quick_form_needed');
    expect(body.card.metadata).toContain('bazi_quick_form');
  });

  it('Branch A single-profile → returns number_input card (fast-path)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/meihua', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      step: string;
      profileId: string;
      card: { metadata: string };
    };
    expect(body.step).toBe('number_input');
    expect(body.profileId).toBe(PROFILE_ID);
    expect(body.card.metadata).toContain('meihua_number_input');
  });

  it('Branch B profileId without numbers → number_input card', async () => {
    const app = buildApp();
    const res = await app.request('/divination/meihua', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        profileId: PROFILE_ID,
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      step: string;
      card: { metadata: string };
    };
    expect(body.step).toBe('number_input');
    expect(body.card.metadata).toContain('meihua_number_input');
  });

  it('Branch B profileId not found → 404', async () => {
    const app = buildApp();
    const res = await app.request('/divination/meihua', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        profileId: 'nonexistent-id',
      }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('档案');
  });

  it('Branch C profileId of another user → 404', async () => {
    const app = buildApp();
    const res = await app.request('/divination/meihua', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        profileId: OTHER_PROFILE_ID,
        numbers: [12, 34, 56],
      }),
    });
    expect(res.status).toBe(404);
  });

  it('Branch C streams SSE on profileId + numbers (meta/progress/token/card/done + meihua_result)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/meihua', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        profileId: PROFILE_ID,
        numbers: [12, 34, 56],
        userQuestion: '近期事业如何',
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const text = await res.text();
    expect(text).toContain('event: meta');
    expect(text).toContain('event: progress');
    expect(text).toContain('event: token');
    expect(text).toContain('event: card');
    expect(text).toContain('event: done');
    expect(text).toContain('meihua_result');
    expect(text).toContain('"intent":"meihua"');
  });
});
