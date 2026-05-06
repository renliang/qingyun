import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { sendOtp, isMockOtpBypass } from '@occult/auth/phone-otp';

/**
 * POST /auth/phone/send-otp
 *
 * 公开端点（无需登录）。下发手机 OTP，进程内 Map 兜底 rate limit（同 phone 60s 一次）。
 *
 * 与 Next 版 (web/app/api/auth/phone/send-otp/route.ts) 行为差异：
 *   - invalid JSON：Next 版返回 `{ error: 'invalid_json' }`；这里走 zValidator 的默认
 *     处理路径，shape 略有差异。前端目前只看 status，shape 差异不影响调用方。
 *   - schema 校验失败：通过 zValidator 自定义 hook 保留 `{ error: 'validation', issues }` 形状。
 */

const Body = z.object({
  phone: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/, 'phone 必须 E.164 形式 +CCNNNNNNN'),
});

export const sendOtpRoute = new Hono();

sendOtpRoute.post(
  '/',
  zValidator('json', Body, (result, c) =>
    result.success
      ? undefined
      : c.json(
          { error: 'validation', issues: result.error.issues },
          400,
        ),
  ),
  (c) => {
    const { phone } = c.req.valid('json');
    const result = sendOtp(phone);
    if (!result.sent) {
      return c.json(
        { error: 'rate_limited', cooldownMs: result.cooldownMs },
        429,
      );
    }
    // mock=true 让前端把 toast 文案换成"任意 6 位即可"
    return c.json({ ok: true, mock: isMockOtpBypass() });
  },
);
