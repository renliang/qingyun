import { Hono } from 'hono';
import { z } from 'zod';
import { listProfiles, createProfile } from '@occult/core/profile/repository';
import { requireAuth } from '../../middleware/auth.js';

/**
 * /me/profiles — 多档案 CRUD（M2.B Task 16, port from web/app/api/me/profiles/route.ts）
 *
 * GET  → 当前用户全部档案（默认档优先）
 * POST → 新建一个档案（is_default=false；改默认走 PUT /me/profiles/:id）
 *
 * requireAuth 兜底 401；body 校验失败 400；body 非法 JSON 400；成功 201。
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

export const profilesRoute = new Hono();

profilesRoute.use('/', requireAuth);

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
