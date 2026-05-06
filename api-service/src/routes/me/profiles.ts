import { Hono } from 'hono';
import { z } from 'zod';
import {
  listProfiles,
  createProfile,
  updateProfile,
  deleteProfile,
  ProfileNotFoundError,
  CannotDeleteDefaultProfileError,
} from '@occult/core/profile/repository';
import { requireAuth } from '../../middleware/auth.js';

/**
 * /me/profiles — 多档案 CRUD（M2.B Task 16+17, port from web/app/api/me/profiles/[...]）
 *
 * GET    /            → 当前用户全部档案（默认档优先）
 * POST   /            → 新建一个档案（is_default=false；改默认走 PUT /:id）
 * PUT    /:id         → 更新档案；带 is_default=true 时原子切默认档
 * DELETE /:id         → 删档案；默认档拒绝（先 PUT 别的档为默认才能删此档）
 *
 * requireAuth 兜底 401；body 校验失败 400；body 非法 JSON 400；
 * ProfileNotFoundError → 404 text "not found"；
 * CannotDeleteDefaultProfileError → 400 JSON。
 */

const CreateBody = z.object({
  nickname: z.string().min(1).max(40),
  avatar_url: z.string().url().optional(),
  gender: z.enum(['male', 'female', 'other']),
  birth_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'birth_date 必须是 YYYY-MM-DD'),
  birth_time: z.string().regex(/^\d{2}:\d{2}$/, 'birth_time 必须是 HH:mm'),
  birth_calendar: z.enum(['solar', 'lunar']).optional(),
  birth_is_leap_month: z.boolean().optional(),
  birth_place: z.string().min(1).max(80),
  current_address: z.string().max(80).optional(),
});

const UpdateBody = z.object({
  nickname: z.string().min(1).max(40).optional(),
  avatar_url: z.string().url().optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
  birth_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'birth_date 必须是 YYYY-MM-DD')
    .optional(),
  birth_time: z
    .string()
    .regex(/^\d{2}:\d{2}$/, 'birth_time 必须是 HH:mm')
    .optional(),
  birth_calendar: z.enum(['solar', 'lunar']).optional(),
  birth_is_leap_month: z.boolean().optional(),
  birth_place: z.string().min(1).max(80).optional(),
  current_address: z.string().max(80).optional(),
  is_default: z.literal(true).optional(),
});

export const profilesRoute = new Hono();

// 给所有 / 与 /:id 路径统一加 requireAuth
profilesRoute.use('*', requireAuth);

profilesRoute.get('/', async (c) => {
  const userId = c.get('userId');
  const data = await listProfiles(userId);
  return c.json({ data });
});

profilesRoute.post('/', async (c) => {
  const userId = c.get('userId');

  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const parsed = CreateBody.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'validation', issues: parsed.error.issues }, 400);
  }

  const created = await createProfile(userId, parsed.data);
  return c.json({ data: created }, 201);
});

profilesRoute.put('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');

  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const parsed = UpdateBody.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'validation', issues: parsed.error.issues }, 400);
  }

  try {
    const updated = await updateProfile(userId, id, parsed.data);
    return c.json({ data: updated });
  } catch (e) {
    if (e instanceof ProfileNotFoundError) {
      return c.text('not found', 404);
    }
    throw e;
  }
});

profilesRoute.delete('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');

  try {
    await deleteProfile(userId, id);
    return c.body(null, 204);
  } catch (e) {
    if (e instanceof ProfileNotFoundError) {
      return c.text('not found', 404);
    }
    if (e instanceof CannotDeleteDefaultProfileError) {
      return c.json({ error: 'cannot_delete_default_profile', message: e.message }, 400);
    }
    throw e;
  }
});
