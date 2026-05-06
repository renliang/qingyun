import { Hono } from 'hono';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * GET /avatar/:file — 静态分发头像图片（M2.B Task 34, port from web/app/api/avatar/[file]/route.ts）
 *
 * Public (no auth). 从 STORAGE_ROOT 读文件并返回 image bytes。
 *
 * 行为：
 *   - 文件名必须匹配 /^[a-f0-9]{64}\.(jpg|png|webp)$/，否则 404
 *   - 计算 path.join 后再 path.relative 校验仍在 STORAGE_ROOT 下，防 path traversal
 *   - 文件不存在返回 404
 *   - 200 返回 image bytes，Cache-Control: public, max-age=31536000, immutable
 *
 * STORAGE_ROOT 通过函数读取，方便测试用 AVATAR_STORAGE_ROOT env 覆盖到 tmp 目录。
 */

const FILE_RE = /^[a-f0-9]{64}\.(jpg|png|webp)$/;

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

function getStorageRoot(): string {
  return (
    process.env.AVATAR_STORAGE_ROOT ??
    path.join(process.cwd(), 'data', 'uploads', 'avatars')
  );
}

export const avatarStaticRoute = new Hono();

avatarStaticRoute.get('/:file', async (c) => {
  const file = c.req.param('file');
  if (!FILE_RE.test(file)) {
    return c.text('not found', 404);
  }
  const root = getStorageRoot();
  const fullPath = path.join(root, file);
  // 防 path traversal: 计算后必须仍在 root 下
  const rel = path.relative(root, fullPath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return c.text('not found', 404);
  }
  try {
    await stat(fullPath);
  } catch {
    return c.text('not found', 404);
  }
  const buf = await readFile(fullPath);
  const ext = file.split('.').pop() ?? 'bin';
  return c.body(new Uint8Array(buf), 200, {
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Content-Length': String(buf.byteLength),
  });
});
