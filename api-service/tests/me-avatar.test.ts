import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { Hono } from 'hono';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { eq } from 'drizzle-orm';
import { getDb } from '@occult/db/client';
import { users, profiles } from '@occult/db/schema';
import { createProfile, updateProfile } from '@occult/core/profile/repository';
import { avatarRoute } from '../src/routes/me/avatar.js';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for POST /me/avatar (Task 18)
 *
 * 用 :memory: SQLite (vitest.setup.ts) — getDb() 自动 migrate.
 * AVATAR_STORAGE_ROOT 用 mkdtemp 隔离每个 test 文件，避免污染 data/uploads/.
 *
 * 各 test 用独立 user 避免默认档状态相互污染（createProfile 总是 is_default=false，
 * 需要默认档时 updateProfile({ is_default: true })）。
 */

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/me/avatar', avatarRoute);
  return app;
}

const TEST_UID_BASE = `me-avatar-${Date.now()}`;

let TMP_AVATAR_DIR: string;

async function seedUser(uid: string): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();
  await db.insert(users).values({ id: uid, created_at: now, updated_at: now });
}

// 一个最小的 1×1 透明 PNG 字节（合法 image/png header），用作"非空且 mime=image/png"
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44,
  0x41, 0x54, 0x78, 0x9c, 0x62, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d,
  0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42,
  0x60, 0x82,
]);

beforeAll(async () => {
  TMP_AVATAR_DIR = await mkdtemp(path.join(os.tmpdir(), 'avatar-test-'));
  process.env.AVATAR_STORAGE_ROOT = TMP_AVATAR_DIR;

  for (const suffix of [
    'no-profile',
    'success-default',
    'success-explicit',
    'profile-not-found',
  ]) {
    await seedUser(`${TEST_UID_BASE}-${suffix}`);
  }
});

afterAll(async () => {
  await rm(TMP_AVATAR_DIR, { recursive: true, force: true });
});

describe('POST /me/avatar', () => {
  beforeEach(() => {
    // 双保险：万一有别的 test 改了 env，每次重置回 tmp
    process.env.AVATAR_STORAGE_ROOT = TMP_AVATAR_DIR;
  });

  it('401 without cookie', async () => {
    const app = buildApp();
    const form = new FormData();
    form.append(
      'file',
      new Blob([PNG_BYTES], { type: 'image/png' }),
      'avatar.png',
    );
    const res = await app.request('/me/avatar', {
      method: 'POST',
      body: form,
    });
    expect(res.status).toBe(401);
  });

  it('400 missing_file (empty form)', async () => {
    const uid = `${TEST_UID_BASE}-success-default`;
    const app = buildApp();
    const form = new FormData();
    const res = await app.request('/me/avatar', {
      method: 'POST',
      headers: { Cookie: `qy_uid=${uid}` },
      body: form,
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('missing_file');
  });

  it('400 invalid_mime (text/plain blob)', async () => {
    const uid = `${TEST_UID_BASE}-success-default`;
    const app = buildApp();
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array([1, 2, 3])], { type: 'text/plain' }),
      'avatar.txt',
    );
    const res = await app.request('/me/avatar', {
      method: 'POST',
      headers: { Cookie: `qy_uid=${uid}` },
      body: form,
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid_mime');
  });

  it('400 empty_file (zero bytes)', async () => {
    const uid = `${TEST_UID_BASE}-success-default`;
    const app = buildApp();
    const form = new FormData();
    form.append(
      'file',
      new Blob([], { type: 'image/png' }),
      'avatar.png',
    );
    const res = await app.request('/me/avatar', {
      method: 'POST',
      headers: { Cookie: `qy_uid=${uid}` },
      body: form,
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('empty_file');
  });

  it('400 file_too_large (>256KB)', async () => {
    const uid = `${TEST_UID_BASE}-success-default`;
    const app = buildApp();
    const form = new FormData();
    // 300KB filler — 仍然 image/png mime
    const big = new Uint8Array(300 * 1024).fill(0xab);
    form.append(
      'file',
      new Blob([big], { type: 'image/png' }),
      'big.png',
    );
    const res = await app.request('/me/avatar', {
      method: 'POST',
      headers: { Cookie: `qy_uid=${uid}` },
      body: form,
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; limit: number };
    expect(body.error).toBe('file_too_large');
    expect(body.limit).toBe(256 * 1024);
  });

  it('400 no_profile (user has no profiles)', async () => {
    const uid = `${TEST_UID_BASE}-no-profile`;
    const app = buildApp();
    const form = new FormData();
    form.append(
      'file',
      new Blob([PNG_BYTES], { type: 'image/png' }),
      'avatar.png',
    );
    const res = await app.request('/me/avatar', {
      method: 'POST',
      headers: { Cookie: `qy_uid=${uid}` },
      body: form,
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('no_profile');
  });

  it('200 success — falls back to default profile', async () => {
    const uid = `${TEST_UID_BASE}-success-default`;
    const created = await createProfile(uid, {
      nickname: 'def',
      gender: 'male',
      birth_date: '1990-01-01',
      birth_time: '12:00',
      birth_place: '北京',
    });
    await updateProfile(uid, created.id, { is_default: true });

    const app = buildApp();
    const form = new FormData();
    form.append(
      'file',
      new Blob([PNG_BYTES], { type: 'image/png' }),
      'avatar.png',
    );
    const res = await app.request('/me/avatar', {
      method: 'POST',
      headers: { Cookie: `qy_uid=${uid}` },
      body: form,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string; profile_id: string };
    expect(body.profile_id).toBe(created.id);
    expect(body.url).toMatch(/^\/api\/avatar\/[a-f0-9]{64}\.png$/);

    // 验证文件确实写到 tmp dir 了
    const filename = body.url.split('/').pop()!;
    const onDisk = await readFile(path.join(TMP_AVATAR_DIR, filename));
    expect(onDisk.byteLength).toBe(PNG_BYTES.byteLength);

    // 验证 DB profiles.avatar_url 已更新
    const db = getDb();
    const [reloaded] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, created.id))
      .limit(1);
    expect(reloaded?.avatar_url).toBe(body.url);
  });

  it('200 success with explicit profile_id', async () => {
    const uid = `${TEST_UID_BASE}-success-explicit`;
    const first = await createProfile(uid, {
      nickname: 'first',
      gender: 'male',
      birth_date: '1990-01-01',
      birth_time: '12:00',
      birth_place: '北京',
    });
    await updateProfile(uid, first.id, { is_default: true });
    const second = await createProfile(uid, {
      nickname: 'second',
      gender: 'female',
      birth_date: '1992-02-02',
      birth_time: '10:00',
      birth_place: '上海',
    });

    const app = buildApp();
    const form = new FormData();
    form.append(
      'file',
      new Blob([PNG_BYTES], { type: 'image/png' }),
      'avatar.png',
    );
    form.append('profile_id', second.id);
    const res = await app.request('/me/avatar', {
      method: 'POST',
      headers: { Cookie: `qy_uid=${uid}` },
      body: form,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string; profile_id: string };
    expect(body.profile_id).toBe(second.id);

    // 验证 DB：second 被更新，first 没被改
    const db = getDb();
    const [reloadedSecond] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, second.id))
      .limit(1);
    expect(reloadedSecond?.avatar_url).toBe(body.url);
    const [reloadedFirst] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, first.id))
      .limit(1);
    expect(reloadedFirst?.avatar_url ?? null).toBeNull();
  });

  it('404 profile_not_found (bogus profile_id)', async () => {
    const uid = `${TEST_UID_BASE}-profile-not-found`;
    // 给该 user 至少建一档（否则会走 no_profile 分支）
    await createProfile(uid, {
      nickname: 'just-one',
      gender: 'male',
      birth_date: '1990-01-01',
      birth_time: '12:00',
      birth_place: '北京',
    });

    const app = buildApp();
    const form = new FormData();
    form.append(
      'file',
      new Blob([PNG_BYTES], { type: 'image/png' }),
      'avatar.png',
    );
    form.append('profile_id', 'does-not-exist');
    const res = await app.request('/me/avatar', {
      method: 'POST',
      headers: { Cookie: `qy_uid=${uid}` },
      body: form,
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('profile_not_found');
  });
});
