import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { sendOtp, __resetForTests } from '@occult/auth/phone-otp';
import { verifyRoute } from '../src/routes/auth/phone/verify.js';

function buildApp(): Hono {
  const app = new Hono();
  app.route('/auth/phone/verify', verifyRoute);
  return app;
}

async function postJson(app: Hono, body: unknown): Promise<Response> {
  return app.request('/auth/phone/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * 拿到 sendOtp 实际生成的 6 位数 code —— phone-otp 的 store 不导出，
 * 这里通过劫持 console.info 抓 `[otp] <phone> <code>` 行。
 */
function captureOtp(phone: string): string {
  const original = console.info;
  let captured: string | null = null;
  console.info = (...args: unknown[]): void => {
    const line = args.join(' ');
    const m = /^\[otp\]\s+(\S+)\s+(\d{6})$/.exec(line);
    if (m && m[1] === phone && m[2]) captured = m[2];
  };
  try {
    const r = sendOtp(phone);
    if (!r.sent) throw new Error('sendOtp rate-limited unexpectedly');
  } finally {
    console.info = original;
  }
  if (!captured) throw new Error('did not capture OTP code from console.info');
  return captured;
}

describe('POST /auth/phone/verify', () => {
  beforeEach(() => {
    __resetForTests();
  });

  it('returns 400 with invalid phone format', async () => {
    const app = buildApp();
    const res = await postJson(app, { phone: 'not-e164', code: '123456' });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('validation');
  });

  it('returns 400 with invalid code format', async () => {
    const app = buildApp();
    const res = await postJson(app, { phone: '+8613000000001', code: 'abc' });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('validation');
  });

  it('returns 400 expired when no OTP was sent for this phone', async () => {
    const app = buildApp();
    const res = await postJson(app, {
      phone: '+8613000000002',
      code: '000000',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('expired');
  });

  it('returns 200 + isNew=true and sets qy_uid cookie for new user', async () => {
    const app = buildApp();
    const phone = '+8613000000003';
    const code = captureOtp(phone);

    const res = await postJson(app, { phone, code });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { userId: string; isNew: boolean };
    expect(typeof body.userId).toBe('string');
    expect(body.userId.length).toBeGreaterThan(0);
    expect(body.isNew).toBe(true);

    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(new RegExp(`qy_uid=${body.userId}`));
    expect(setCookie).toMatch(/Path=\//i);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
  });

  it('returns 200 + isNew=false for returning user with same phone', async () => {
    const app = buildApp();
    const phone = '+8613000000004';

    // 1st verify → bind phone
    const code1 = captureOtp(phone);
    const res1 = await postJson(app, { phone, code: code1 });
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as { userId: string; isNew: boolean };
    expect(body1.isNew).toBe(true);

    // 2nd verify (same phone, fresh OTP) → same userId, isNew=false
    __resetForTests(); // clear OTP store but DB persists for this process
    const code2 = captureOtp(phone);
    const res2 = await postJson(app, { phone, code: code2 });
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as { userId: string; isNew: boolean };
    expect(body2.userId).toBe(body1.userId);
    expect(body2.isNew).toBe(false);
  });
});
