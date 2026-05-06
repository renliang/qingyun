import { describe, it, expect, beforeAll } from 'vitest';
import { Hono } from 'hono';
import { getDb } from '@occult/db/client';
import { users } from '@occult/db/schema';
import { profilesRoute } from '../src/routes/me/profiles.js';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for GET/POST /me/profiles (Task 16)
 *
 * 用 :memory: SQLite (vitest.setup.ts) — getDb() 自动 migrate.
 * profiles.user_id FK → users.id；测试需先 INSERT 一条 user。
 */

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/me/profiles', profilesRoute);
  return app;
}

const TEST_UID = `me-profiles-test-${Date.now()}`;
const cookie = `qy_uid=${TEST_UID}`;

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();
  await db.insert(users).values({ id: TEST_UID, created_at: now, updated_at: now });
});

describe('/me/profiles', () => {
  it('GET 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/me/profiles');
    expect(res.status).toBe(401);
  });

  it('POST 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/me/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(401);
  });

  it('POST 400 invalid JSON', async () => {
    const app = buildApp();
    const res = await app.request('/me/profiles', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: 'not-json',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid_json');
  });

  it('POST 400 validation fail (missing nickname)', async () => {
    const app = buildApp();
    const res = await app.request('/me/profiles', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gender: 'male',
        birth_date: '1990-01-01',
        birth_time: '12:00',
        birth_place: 'Beijing',
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('validation');
  });

  it('POST 201 creates a profile', async () => {
    const app = buildApp();
    const res = await app.request('/me/profiles', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname: '测试档案',
        gender: 'male',
        birth_date: '1990-01-01',
        birth_time: '12:00',
        birth_place: '北京',
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { data: { id: string; nickname: string } };
    expect(body.data.nickname).toBe('测试档案');
    expect(body.data.id).toMatch(/^[\w-]+$/);
  });

  it('GET 200 returns created profiles', async () => {
    const app = buildApp();
    const res = await app.request('/me/profiles', {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ nickname: string }> };
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThanOrEqual(1);
    const nicknames = body.data.map((p) => p.nickname);
    expect(nicknames).toContain('测试档案');
  });
});
