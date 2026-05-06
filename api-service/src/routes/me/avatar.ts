import { Hono } from 'hono';
import { createHash } from 'node:crypto';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { getDb } from '@occult/db/client';
import { profiles } from '@occult/db/schema';
import { requireAuth } from '../../middleware/auth.js';

/**
 * POST /me/avatar — 上传当前用户的头像（M2.B Task 18, port from web/app/api/me/avatar/route.ts）
 *
 * multipart/form-data：
 *   file: image/jpeg|png|webp，<= 256 KB
 *   profile_id: 可选，目标档案 id（默认默认档）
 *
 * 服务端只校验 mime / size，写到 STORAGE_ROOT/<sha256>.<ext>，
 * 然后 UPDATE profiles.avatar_url。返回 { url, profile_id }。
 *
 * STORAGE_ROOT 通过函数读取，方便测试用 AVATAR_STORAGE_ROOT env 覆盖到 tmp 目录。
 */

const MAX_BYTES = 256 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

function extFromMime(mime: string): string {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'bin';
}

function getStorageRoot(): string {
  return (
    process.env.AVATAR_STORAGE_ROOT ??
    path.join(process.cwd(), 'data', 'uploads', 'avatars')
  );
}

export const avatarRoute = new Hono();

avatarRoute.use('/', requireAuth);

avatarRoute.post('/', async (c) => {
  const userId = c.get('userId');

  let body: Record<string, string | File | (string | File)[]>;
  try {
    body = await c.req.parseBody();
  } catch {
    return c.json({ error: 'invalid_form' }, 400);
  }

  const file = body['file'];
  const profileIdRaw = body['profile_id'];

  if (!(file instanceof File)) {
    return c.json({ error: 'missing_file' }, 400);
  }
  if (!ALLOWED_MIME.has(file.type)) {
    return c.json({ error: 'invalid_mime' }, 400);
  }
  if (file.size === 0) {
    return c.json({ error: 'empty_file' }, 400);
  }
  if (file.size > MAX_BYTES) {
    return c.json({ error: 'file_too_large', limit: MAX_BYTES }, 400);
  }

  const buf = Buffer.from(await file.arrayBuffer());
  const hash = createHash('sha256').update(buf).digest('hex');
  const ext = extFromMime(file.type);
  const filename = `${hash}.${ext}`;
  const storageRoot = getStorageRoot();
  const fullPath = path.join(storageRoot, filename);
  await mkdir(storageRoot, { recursive: true });
  await writeFile(fullPath, buf);

  const url = `/api/avatar/${filename}`;

  const db = getDb();
  const list = await db
    .select()
    .from(profiles)
    .where(eq(profiles.user_id, userId));
  const targetId =
    typeof profileIdRaw === 'string' && profileIdRaw.length > 0
      ? profileIdRaw
      : (list.find((p) => p.is_default)?.id ?? list[0]?.id);
  if (!targetId) {
    return c.json({ error: 'no_profile' }, 400);
  }
  // 校验越权：profile 必须属于当前 user
  const target = list.find((p) => p.id === targetId);
  if (!target) {
    return c.json({ error: 'profile_not_found' }, 404);
  }

  await db
    .update(profiles)
    .set({ avatar_url: url, updated_at: new Date().toISOString() })
    .where(eq(profiles.id, targetId));

  return c.json({ url, profile_id: targetId });
});
