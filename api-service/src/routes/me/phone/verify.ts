import { Hono } from 'hono';
import { z } from 'zod';
import { sendOtp } from '@occult/auth/phone-otp';
import { requireAuth } from '../../../middleware/auth.js';

/**
 * POST /me/phone/verify — 已登录用户给目标手机号下发 OTP（M2.B Task 20,
 *   port from web/app/api/me/phone/verify/route.ts）。
 *
 * 与 /auth/phone/send-otp 的差异：
 *   - 此路由要求 requireAuth（绑定/换绑已有账号场景）
 *   - 返回 { sent: true }，不携带 mock 字段
 *
 * 流程：
 *   1. requireAuth → 401 if no cookie
 *   2. body { phone } 通过 zod 校验（E.164 strict）
 *   3. sendOtp(phone)：
 *      - 通过 → 200 { sent: true }
 *      - 冷却中 → 429 { error: 'rate_limited', cooldownMs }
 */

const PhoneBody = z.object({
  phone: z.string().regex(/^\+[1-9]\d{6,14}$/),
});

export const phoneVerifyRoute = new Hono();

phoneVerifyRoute.use('/', requireAuth);

phoneVerifyRoute.post('/', async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const parsed = PhoneBody.safeParse(raw);
  if (!parsed.success) {
    return c.json(
      { error: 'validation', issues: parsed.error.issues },
      400,
    );
  }

  const result = sendOtp(parsed.data.phone);
  if (!result.sent) {
    return c.json(
      { error: 'rate_limited', cooldownMs: result.cooldownMs },
      429,
    );
  }

  return c.json({ sent: true });
});
