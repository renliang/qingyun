import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { Hono } from 'hono';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { avatarStaticRoute } from '../src/routes/avatar.js';
import { errorHandler } from '../src/middleware/error-handler.js';

/**
 * Tests for GET /avatar/:file (Task 34)
 *
 * 用 mkdtemp 隔离测试用的 STORAGE_ROOT，beforeAll 写入 3 个不同扩展名的假图。
 * 验证 4 条路径：404 invalid format、404 missing、404 unsupported ext，
 * 以及每个扩展名的 200 + 正确 Content-Type / Cache-Control。
 */

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/avatar', avatarStaticRoute);
  return app;
}

const VALID_HASH = 'a'.repeat(64);

let TMP_DIR: string;

// 各扩展名的 magic bytes —— 不必是合法图，仅用于内容比对
const FAKE_JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const FAKE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const FAKE_WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46]);

beforeAll(async () => {
  TMP_DIR = await mkdtemp(path.join(os.tmpdir(), 'avatar-static-'));
  process.env.AVATAR_STORAGE_ROOT = TMP_DIR;

  await writeFile(path.join(TMP_DIR, `${VALID_HASH}.jpg`), FAKE_JPG);
  await writeFile(path.join(TMP_DIR, `${VALID_HASH}.png`), FAKE_PNG);
  await writeFile(path.join(TMP_DIR, `${VALID_HASH}.webp`), FAKE_WEBP);
});

afterAll(async () => {
  await rm(TMP_DIR, { recursive: true, force: true });
});

describe('GET /avatar/:file', () => {
  beforeEach(() => {
    // 双保险：万一别的 test 改了 env，每次重置回 tmp
    process.env.AVATAR_STORAGE_ROOT = TMP_DIR;
  });

  it('returns 404 for invalid filename format', async () => {
    const app = buildApp();
    const res = await app.request('/avatar/not-a-hash.jpg');
    expect(res.status).toBe(404);
  });

  it('returns 404 for unsupported extension (valid hash, .gif)', async () => {
    const app = buildApp();
    const res = await app.request(`/avatar/${VALID_HASH}.gif`);
    expect(res.status).toBe(404);
  });

  it('returns 404 for non-existent file with valid format', async () => {
    const app = buildApp();
    const res = await app.request(`/avatar/${'b'.repeat(64)}.jpg`);
    expect(res.status).toBe(404);
  });

  it('returns 404 for hash too short', async () => {
    const app = buildApp();
    const res = await app.request(`/avatar/${'a'.repeat(63)}.jpg`);
    expect(res.status).toBe(404);
  });

  it('serves jpg with correct headers and bytes', async () => {
    const app = buildApp();
    const res = await app.request(`/avatar/${VALID_HASH}.jpg`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.byteLength).toBe(FAKE_JPG.byteLength);
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
  });

  it('serves png with correct content-type and bytes', async () => {
    const app = buildApp();
    const res = await app.request(`/avatar/${VALID_HASH}.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.byteLength).toBe(FAKE_PNG.byteLength);
    expect(bytes[0]).toBe(0x89);
    expect(bytes[1]).toBe(0x50);
  });

  it('serves webp with correct content-type and bytes', async () => {
    const app = buildApp();
    const res = await app.request(`/avatar/${VALID_HASH}.webp`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.byteLength).toBe(FAKE_WEBP.byteLength);
    expect(bytes[0]).toBe(0x52);
    expect(bytes[1]).toBe(0x49);
  });
});
