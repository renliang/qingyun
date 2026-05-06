import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { verifyOtp } from '@occult/auth/phone-otp';
import { ensureUserWithPlaceholderProfile } from '@occult/auth/ensure-placeholder-profile';
import { SESSION_COOKIE_KEY } from '@occult/auth/session-keys';
import { shouldSecureCookie } from '@occult/auth/cookie-flags';
import { getDb } from '@occult/db/client';
import { phoneBind } from '@occult/db/schema';

/**
 * POST /auth/phone/verify
 *
 * 校验 OTP → 命中 phone_bind 走老用户登录，否则建新 user + bind 并写 qy_uid。
 *
 * 与 Next 版 (web/app/api/auth/phone/verify/route.ts) 行为差异：
 *   - cookie 写入：Next 版用 `setSessionCookie(NextResponse, userId)`；这里直接调
 *     hono/cookie 的 setCookie，但属性 (httpOnly / sameSite=Lax / secure / maxAge=1y / path=/)
 *     与 Next 版完全一致。
 *   - invalid JSON：通过 zValidator 默认处理（与 send-otp 同形）。
 */

const Body = z.object({
  phone: z.string().regex(/^\+[1-9]\d{6,14}$/),
  code: z.string().regex(/^\d{6}$/),
});

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export const verifyRoute = new Hono();

verifyRoute.post(
  '/',
  zValidator('json', Body, (result, c) =>
    result.success
      ? undefined
      : c.json(
          { error: 'validation', issues: result.error.issues },
          400,
        ),
  ),
  async (c) => {
    const { phone, code } = c.req.valid('json');

    const result = await verifyOtp(phone, code);
    if (!result.ok) {
      const status = result.reason === 'too_many_attempts' ? 429 : 400;
      return c.json({ error: result.reason }, status as 400 | 429);
    }

    const db = getDb();

    // 已绑过 phone → 直接登录
    const existing = await db
      .select({ user_id: phoneBind.user_id })
      .from(phoneBind)
      .where(eq(phoneBind.phone_e164, phone))
      .limit(1);

    let userId: string;
    let isNew: boolean;
    if (existing.length > 0 && existing[0]) {
      userId = existing[0].user_id;
      isNew = false;
      ensureUserWithPlaceholderProfile(userId);
    } else {
      userId = crypto.randomUUID();
      ensureUserWithPlaceholderProfile(userId);
      const now = new Date().toISOString();
      await db.insert(phoneBind).values({
        user_id: userId,
        phone_e164: phone,
        bound_at: now,
      });
      isNew = true;
    }

    setCookie(c, SESSION_COOKIE_KEY, userId, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: shouldSecureCookie(),
      maxAge: ONE_YEAR_SECONDS,
      path: '/',
    });

    return c.json({ userId, isNew });
  },
);
