import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { phoneVerifyRoute } from '../src/routes/me/phone/verify.js';

let __reset: (() => void) | undefined;
try {
  const mod = await import('@occult/auth/phone-otp');
  __reset = (mod as Record<string, unknown>).__resetForTests as
    | (() => void)
    | undefined;
} catch {
  /* ignore */
}

function buildApp(): Hono {
  const app = new Hono();
  app.route('/me/phone/verify', phoneVerifyRoute);
  return app;
}

const TEST_UID = 'me-phone-verify-test-' + Date.now();

beforeEach(() => {
  __reset?.();
});

describe('POST /me/phone/verify', () => {
  it('returns 401 without cookie', async () => {
    const app = buildApp();
    const res = await app.request('/me/phone/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '+8613111111111' }),
    });
    expect(res.status).toBe(401);
  });

  it('returns 400 on invalid JSON', async () => {
    const app = buildApp();
    const res = await app.request('/me/phone/verify', {
      method: 'POST',
      headers: {
        Cookie: `qy_uid=${TEST_UID}`,
        'Content-Type': 'application/json',
      },
      body: 'not-json',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid_json');
  });

  it('returns 400 validation on bad phone', async () => {
    const app = buildApp();
    const res = await app.request('/me/phone/verify', {
      method: 'POST',
      headers: {
        Cookie: `qy_uid=${TEST_UID}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ phone: 'no-plus-prefix' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('validation');
  });

  it('returns 200 sent for fresh phone', async () => {
    const app = buildApp();
    const phone = '+86' + Date.now().toString().slice(-10);
    const res = await app.request('/me/phone/verify', {
      method: 'POST',
      headers: {
        Cookie: `qy_uid=${TEST_UID}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ phone }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sent: boolean };
    expect(body.sent).toBe(true);
  });

  it('returns 429 rate_limited on second call within cooldown', async () => {
    const app = buildApp();
    const phone = '+86' + (Date.now() + 1).toString().slice(-10);

    const r1 = await app.request('/me/phone/verify', {
      method: 'POST',
      headers: {
        Cookie: `qy_uid=${TEST_UID}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ phone }),
    });
    expect(r1.status).toBe(200);

    const r2 = await app.request('/me/phone/verify', {
      method: 'POST',
      headers: {
        Cookie: `qy_uid=${TEST_UID}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ phone }),
    });
    expect(r2.status).toBe(429);
    const body = (await r2.json()) as { error: string; cooldownMs: number };
    expect(body.error).toBe('rate_limited');
    expect(typeof body.cooldownMs).toBe('number');
  });
});
