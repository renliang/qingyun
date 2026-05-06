import { describe, it, expect, beforeAll } from 'vitest';
import { Hono } from 'hono';
import { getDb } from '@occult/db/client';
import { users } from '@occult/db/schema';
import { createProfile, updateProfile } from '@occult/core/profile/repository';
import { profilesRoute } from '../src/routes/me/profiles.js';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for PUT/DELETE /me/profiles/:id (Task 17)
 *
 * 用 :memory: SQLite (vitest.setup.ts) — getDb() 自动 migrate.
 * profiles.user_id FK → users.id；测试需先 INSERT 一条 user。
 *
 * Test 之间不共享 user，避免 default-profile 状态相互污染（每个 user
 * 第一个 createProfile 会被自动设成默认档）。
 */

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/me/profiles', profilesRoute);
  return app;
}

const TEST_UID_BASE = `me-profiles-by-id-${Date.now()}`;

async function seedUser(uid: string): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();
  await db.insert(users).values({ id: uid, created_at: now, updated_at: now });
}

beforeAll(async () => {
  // 预备一组 user 供下面各测试用，避免 FK 失败
  for (const suffix of [
    'put-401',
    'put-404',
    'put-bad-json',
    'put-validation',
    'put-success',
    'put-default-swap',
    'del-401',
    'del-404',
    'del-success',
    'del-default-blocked',
  ]) {
    await seedUser(`${TEST_UID_BASE}-${suffix}`);
  }
});

describe('PUT /me/profiles/:id', () => {
  it('401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/me/profiles/some-id', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'x' }),
    });
    expect(res.status).toBe(401);
  });

  it('404 when profile does not exist', async () => {
    const uid = `${TEST_UID_BASE}-put-404`;
    const app = buildApp();
    const res = await app.request('/me/profiles/does-not-exist', {
      method: 'PUT',
      headers: { Cookie: `qy_uid=${uid}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'whatever' }),
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('not found');
  });

  it('400 invalid JSON', async () => {
    const uid = `${TEST_UID_BASE}-put-bad-json`;
    const app = buildApp();
    const res = await app.request('/me/profiles/some-id', {
      method: 'PUT',
      headers: { Cookie: `qy_uid=${uid}`, 'Content-Type': 'application/json' },
      body: 'not-json',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid_json');
  });

  it('400 validation fail (bad birth_date format)', async () => {
    const uid = `${TEST_UID_BASE}-put-validation`;
    const app = buildApp();
    const res = await app.request('/me/profiles/some-id', {
      method: 'PUT',
      headers: { Cookie: `qy_uid=${uid}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ birth_date: '90-1-1' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('validation');
  });

  it('200 updates nickname', async () => {
    const uid = `${TEST_UID_BASE}-put-success`;
    const created = await createProfile(uid, {
      nickname: 'old-name',
      gender: 'male',
      birth_date: '1990-01-01',
      birth_time: '12:00',
      birth_place: '北京',
    });

    const app = buildApp();
    const res = await app.request(`/me/profiles/${created.id}`, {
      method: 'PUT',
      headers: { Cookie: `qy_uid=${uid}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'new-name' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { id: string; nickname: string } };
    expect(body.data.id).toBe(created.id);
    expect(body.data.nickname).toBe('new-name');
  });

  it('200 atomic default switch with is_default=true', async () => {
    const uid = `${TEST_UID_BASE}-put-default-swap`;
    const first = await createProfile(uid, {
      nickname: 'first',
      gender: 'male',
      birth_date: '1990-01-01',
      birth_time: '12:00',
      birth_place: '北京',
    });
    // 把 first 升为默认（createProfile 总是插入 is_default=false）
    await updateProfile(uid, first.id, { is_default: true });

    const second = await createProfile(uid, {
      nickname: 'second',
      gender: 'female',
      birth_date: '1992-02-02',
      birth_time: '10:00',
      birth_place: '上海',
    });

    const app = buildApp();
    const res = await app.request(`/me/profiles/${second.id}`, {
      method: 'PUT',
      headers: { Cookie: `qy_uid=${uid}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_default: true }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { id: string; is_default: boolean } };
    expect(body.data.id).toBe(second.id);
    expect(body.data.is_default).toBe(true);

    // 复查：原默认档应被翻成 false
    const list = await app.request('/me/profiles', {
      headers: { Cookie: `qy_uid=${uid}` },
    });
    const listBody = (await list.json()) as {
      data: Array<{ id: string; is_default: boolean }>;
    };
    const firstAfter = listBody.data.find((p) => p.id === first.id);
    expect(firstAfter?.is_default).toBe(false);
  });
});

describe('DELETE /me/profiles/:id', () => {
  it('401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/me/profiles/some-id', { method: 'DELETE' });
    expect(res.status).toBe(401);
  });

  it('404 when profile does not exist', async () => {
    const uid = `${TEST_UID_BASE}-del-404`;
    const app = buildApp();
    const res = await app.request('/me/profiles/does-not-exist', {
      method: 'DELETE',
      headers: { Cookie: `qy_uid=${uid}` },
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('not found');
  });

  it('204 deletes a non-default profile', async () => {
    const uid = `${TEST_UID_BASE}-del-success`;
    // 第一档 → default；第二档 → 非默认，可删
    await createProfile(uid, {
      nickname: 'keep-default',
      gender: 'male',
      birth_date: '1990-01-01',
      birth_time: '12:00',
      birth_place: '北京',
    });
    const second = await createProfile(uid, {
      nickname: 'to-delete',
      gender: 'female',
      birth_date: '1992-02-02',
      birth_time: '10:00',
      birth_place: '上海',
    });

    const app = buildApp();
    const res = await app.request(`/me/profiles/${second.id}`, {
      method: 'DELETE',
      headers: { Cookie: `qy_uid=${uid}` },
    });
    expect(res.status).toBe(204);

    // 复查 list — 应不再包含 second
    const list = await app.request('/me/profiles', {
      headers: { Cookie: `qy_uid=${uid}` },
    });
    const listBody = (await list.json()) as {
      data: Array<{ id: string }>;
    };
    expect(listBody.data.find((p) => p.id === second.id)).toBeUndefined();
  });

  it('400 cannot_delete_default_profile when target is default', async () => {
    const uid = `${TEST_UID_BASE}-del-default-blocked`;
    const onlyOne = await createProfile(uid, {
      nickname: 'only-default',
      gender: 'male',
      birth_date: '1990-01-01',
      birth_time: '12:00',
      birth_place: '北京',
    });
    // createProfile 总是 is_default=false，需先升为默认才能触发 CannotDeleteDefaultProfileError
    await updateProfile(uid, onlyOne.id, { is_default: true });

    const app = buildApp();
    const res = await app.request(`/me/profiles/${onlyOne.id}`, {
      method: 'DELETE',
      headers: { Cookie: `qy_uid=${uid}` },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('cannot_delete_default_profile');
    expect(typeof body.message).toBe('string');
    expect(body.message.length).toBeGreaterThan(0);
  });
});
