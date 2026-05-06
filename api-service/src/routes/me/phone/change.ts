import { Hono } from 'hono';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { verifyOtp } from '@occult/auth/phone-otp';
import { getDb } from '@occult/db/client';
import { phoneBind } from '@occult/db/schema';
import { requireAuth } from '../../../middleware/auth.js';

/**
 * POST /me/phone/change — 校验 OTP 并 upsert phone_bind（M2.B Task 19,
 *   port from web/app/api/me/phone/change/route.ts）。
 *
 * 流程：
 *   1. requireAuth → c.get('userId')
 *   2. body { phone, code } 通过 zod 校验
 *   3. verifyOtp 通过 → upsert phone_bind（PK 是 user_id）
 *      - 已绑过：UPDATE phone_e164 + last_changed_at
 *      - 未绑过：INSERT 新行
 *   4. phone_e164 全局 unique，被别人绑过会触发 SQLITE_CONSTRAINT → 409
 *      phone_already_bound
 */

// E.164 strict: leading + REQUIRED. Without `+` the store key would diverge
// from the send-OTP key, making verify always fail closed with `expired`.
const ChangeBody = z.object({
  phone: z.string().regex(/^\+[1-9]\d{6,14}$/),
  code: z.string().regex(/^\d{6}$/),
});

export const phoneChangeRoute = new Hono();

phoneChangeRoute.use('/', requireAuth);

phoneChangeRoute.post('/', async (c) => {
  const userId = c.get('userId');

  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const parsed = ChangeBody.safeParse(raw);
  if (!parsed.success) {
    return c.json(
      { error: 'validation', issues: parsed.error.issues },
      400,
    );
  }
  const { phone, code } = parsed.data;

  const result = await verifyOtp(phone, code);
  if (!result.ok) {
    return c.json({ error: 'verify_failed', reason: result.reason }, 400);
  }

  const db = getDb();
  const now = new Date().toISOString();
  try {
    const [existing] = await db
      .select()
      .from(phoneBind)
      .where(eq(phoneBind.user_id, userId))
      .limit(1);
    if (existing) {
      await db
        .update(phoneBind)
        .set({ phone_e164: phone, last_changed_at: now })
        .where(eq(phoneBind.user_id, userId));
    } else {
      await db.insert(phoneBind).values({
        user_id: userId,
        phone_e164: phone,
        bound_at: now,
      });
    }
  } catch (e) {
    // phone_e164 全局 unique → 已被另一用户绑定
    if (e instanceof Error && /UNIQUE|constraint/i.test(e.message)) {
      return c.json({ error: 'phone_already_bound' }, 409);
    }
    throw e;
  }

  return c.json({ ok: true });
});
