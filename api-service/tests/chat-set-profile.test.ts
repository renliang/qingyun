import { describe, it, expect, beforeAll } from 'vitest';
import { Hono } from 'hono';
import { getDb } from '@occult/db/client';
import { users } from '@occult/db/schema';
import { setProfileRoute } from '../src/routes/chat/set-profile.js';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for POST /chat/set-profile (Task 24)
 *
 * 用 :memory: SQLite (vitest.setup.ts) — getDb() 自动 migrate。
 * 验证：
 *  - requireAuth 兜底 401
 *  - body 校验 400
 *  - conv/profile ownership 检查 → 404 (含 cross-user 安全测试)
 *  - 200 成功路径 + DB 真的写进去了
 */

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/chat/set-profile', setProfileRoute);
  return app;
}

const TEST_UID = `set-profile-user-${Date.now()}`;
const OTHER_UID = `set-profile-other-${Date.now()}`;
const cookie = `qy_uid=${TEST_UID}`;

// 共享种子：把 user / 一个属于 TEST_UID 的会话 / 一个属于 TEST_UID 的 profile / 一个属于 OTHER_UID 的会话 都建好
const CONV_ID = `set-profile-conv-${Date.now()}`;
const PROFILE_ID = `set-profile-prof-${Date.now()}`;
const OTHER_CONV_ID = `set-profile-other-conv-${Date.now()}`;

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();

  await db.insert(users).values({ id: TEST_UID, created_at: now, updated_at: now });
  await db.insert(users).values({ id: OTHER_UID, created_at: now, updated_at: now });

  // TEST_UID 的会话
  db.$client
    .prepare(
      'INSERT INTO conversations (id, user_id, title, last_message_at, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(CONV_ID, TEST_UID, 'set-profile 测试', now, now);

  // TEST_UID 的 profile（NOT NULL: nickname / gender / birth_date / birth_time / birth_place）
  db.$client
    .prepare(
      `INSERT INTO profiles
        (id, user_id, is_default, nickname, gender, birth_date, birth_time, birth_calendar, birth_place, created_at, updated_at)
        VALUES (?, ?, 1, ?, 'other', '1990-01-01', '12:00', 'solar', '未填', ?, ?)`,
    )
    .run(PROFILE_ID, TEST_UID, '测试本人', now, now);

  // OTHER_UID 的会话（用于 cross-user 安全测试）
  db.$client
    .prepare(
      'INSERT INTO conversations (id, user_id, title, last_message_at, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(OTHER_CONV_ID, OTHER_UID, '别人的会话', now, now);
});

describe('POST /chat/set-profile', () => {
  it('returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/chat/set-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID, profileId: PROFILE_ID }),
    });
    expect(res.status).toBe(401);
  });

  it('returns 400 when body is not valid JSON', async () => {
    const app = buildApp();
    const res = await app.request('/chat/set-profile', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: 'not-json',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('请求体');
  });

  it('returns 400 when conversationId is missing', async () => {
    const app = buildApp();
    const res = await app.request('/chat/set-profile', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId: PROFILE_ID }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 when profileId is missing', async () => {
    const app = buildApp();
    const res = await app.request('/chat/set-profile', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 when conversationId is empty string', async () => {
    const app = buildApp();
    const res = await app.request('/chat/set-profile', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: '', profileId: PROFILE_ID }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 when conversation doesn't exist", async () => {
    const app = buildApp();
    const res = await app.request('/chat/set-profile', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: 'made-up-conv-xxx',
        profileId: PROFILE_ID,
      }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('会话不存在');
  });

  it('returns 404 when conversation belongs to another user (cross-user safety)', async () => {
    // 用 TEST_UID 的 cookie 去碰 OTHER_UID 的会话 → 必须 404，不能 200
    const app = buildApp();
    const res = await app.request('/chat/set-profile', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: OTHER_CONV_ID,
        profileId: PROFILE_ID,
      }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('会话不存在');
  });

  it("returns 404 when profile doesn't exist", async () => {
    const app = buildApp();
    const res = await app.request('/chat/set-profile', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: CONV_ID,
        profileId: 'made-up-profile-xxx',
      }),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('档案');
  });

  it('200 updates conversation.profile_id and returns ok', async () => {
    const app = buildApp();
    const res = await app.request('/chat/set-profile', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: CONV_ID, profileId: PROFILE_ID }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      conversationId: string;
      profileId: string;
    };
    expect(body.ok).toBe(true);
    expect(body.conversationId).toBe(CONV_ID);
    expect(body.profileId).toBe(PROFILE_ID);

    // 验证 DB 真的写进去了
    const db = getDb();
    const row = db.$client
      .prepare('SELECT profile_id FROM conversations WHERE id = ?')
      .get(CONV_ID) as { profile_id: string | null } | undefined;
    expect(row?.profile_id).toBe(PROFILE_ID);
  });
});
