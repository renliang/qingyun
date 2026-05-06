import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { Hono } from 'hono';
import { getDb } from '@occult/db/client';
import { users, conversations, profiles } from '@occult/db/schema';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for POST /divination/bazi (Plan A M2.B Task 26)
 *
 * 验证项：
 *   1. 401 无 cookie
 *   2. 400 conversationId 缺失
 *   3. 400 安全词命中（quickFormData 字段）
 *   4. 404 cross-user 别人的 conversation
 *   5. 200 Branch A — 无 profile → quick_form_needed 卡
 *   6. 200 Branch A — 1 个 profile → focus_picker 卡（fast-path）
 *   7. 200 Branch B — quickFormData → 创建档案 + focus_picker 卡
 *   8. 404 Branch C — profileId 不存在
 *   9. 200 Branch C — profileId 但无 focus → focus_picker 卡
 *  10. 404 Branch D — profileId 不属于当前用户
 *  11. 200 Branch D — 完整请求 → SSE meta/progress/token/card/done + bazi_result
 *
 * AI 调用通过 vi.mock('@occult/core/ai/client') 替换为 fake stream，
 * 避开真实 gateway / env 依赖。
 */

vi.mock('@occult/core/ai/client', () => ({
  chat: vi.fn(async () => ({
    textStream: (async function* () {
      yield '【综合运势】';
      yield '日主庚金生于戌月，';
      yield '八字偏旺，';
      yield '建议稳中求进。';
    })(),
    usage: Promise.resolve({ totalTokens: 120 }),
  })),
}));

const { baziRoute } = await import('../src/routes/divination/bazi.js');

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/divination/bazi', baziRoute);
  return app;
}

const TEST_UID = `bazi-test-${Date.now()}`;
const NOPROF_UID = `bazi-noprof-${Date.now()}`;
const OTHER_UID = `bazi-other-${Date.now()}`;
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

  CONV_ID = `conv-bz-${Date.now()}`;
  NOPROF_CONV_ID = `conv-bz-noprof-${Date.now()}`;
  OTHER_CONV_ID = `conv-bz-other-${Date.now()}`;

  await db.insert(conversations).values([
    { id: CONV_ID, user_id: TEST_UID, title: 'bazi test', last_message_at: now },
    {
      id: NOPROF_CONV_ID,
      user_id: NOPROF_UID,
      title: 'bazi noprof test',
      last_message_at: now,
    },
    {
      id: OTHER_CONV_ID,
      user_id: OTHER_UID,
      title: '别人的会话',
      last_message_at: now,
    },
  ]);

  PROFILE_ID = `prof-bz-${Date.now()}`;
  OTHER_PROFILE_ID = `prof-bz-other-${Date.now()}`;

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

describe('POST /divination/bazi', () => {
  it('returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/divination/bazi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID }),
    });
    expect(res.status).toBe(401);
  });

  it('returns 400 when conversationId is missing', async () => {
    const app = buildApp();
    const res = await app.request('/divination/bazi', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('conversationId');
  });

  it('returns 400 when safety guard hits (quickFormData)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/bazi', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        quickFormData: {
          gender: 'male',
          birth_time: '1995-03-22 09:00',
          // "毒品" 是 HARD_DENY 词
          birth_place: '毒品交易市场',
        },
      }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 404 when conversation belongs to another user', async () => {
    const app = buildApp();
    const res = await app.request('/divination/bazi', {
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
    const res = await app.request('/divination/bazi', {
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

  it('Branch A single-profile → returns focus_picker card (fast-path)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/bazi', {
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
    expect(body.step).toBe('focus_picker');
    expect(body.profileId).toBe(PROFILE_ID);
    expect(body.card.metadata).toContain('bazi_focus_picker');
  });

  it('Branch B quickFormData → creates profile + focus_picker card', async () => {
    // 用一个全新用户避免污染上面 Branch A 的"单档案"测试
    const NEW_UID = `bazi-new-${Date.now()}`;
    const NEW_CONV_ID = `conv-bz-new-${Date.now()}`;
    const newCookie = `qy_uid=${NEW_UID}`;
    const db = getDb();
    const now = new Date().toISOString();
    await db.insert(users).values({ id: NEW_UID, created_at: now, updated_at: now });
    await db.insert(conversations).values({
      id: NEW_CONV_ID,
      user_id: NEW_UID,
      title: 'bazi new',
      last_message_at: now,
    });

    const app = buildApp();
    const res = await app.request('/divination/bazi', {
      method: 'POST',
      headers: { Cookie: newCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: NEW_CONV_ID,
        quickFormData: {
          gender: 'female',
          birth_time: '1992-08-10 06:30',
          birth_place: '南京',
        },
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      step: string;
      profileId: string;
      card: { metadata: string };
    };
    expect(body.step).toBe('profile_created_focus_picker');
    expect(body.profileId).toMatch(/^[\w-]+$/);
    expect(body.card.metadata).toContain('bazi_focus_picker');
  });

  it('Branch C profileId not found → 404', async () => {
    const app = buildApp();
    const res = await app.request('/divination/bazi', {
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

  it('Branch C profileId without focus → focus_picker card', async () => {
    const app = buildApp();
    const res = await app.request('/divination/bazi', {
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
    expect(body.step).toBe('focus_picker');
    expect(body.card.metadata).toContain('bazi_focus_picker');
  });

  it('Branch D profileId of another user → 404', async () => {
    const app = buildApp();
    const res = await app.request('/divination/bazi', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        profileId: OTHER_PROFILE_ID,
        focus: '综合',
      }),
    });
    expect(res.status).toBe(404);
  });

  it('Branch D streams SSE on profileId + focus (meta/progress/token/card/done + bazi_result)', async () => {
    const app = buildApp();
    const res = await app.request('/divination/bazi', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        profileId: PROFILE_ID,
        focus: '综合',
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
    expect(text).toContain('bazi_result');
    expect(text).toContain('"intent":"bazi"');
  });
});
