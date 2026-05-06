import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { sendOtpRoute } from '../src/routes/auth/phone/send-otp.js';

function buildApp(): Hono {
  const app = new Hono();
  app.route('/auth/phone/send-otp', sendOtpRoute);
  return app;
}

async function postJson(app: Hono, body: unknown): Promise<Response> {
  return app.request('/auth/phone/send-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /auth/phone/send-otp', () => {
  it('returns 200 ok with valid phone', async () => {
    const app = buildApp();
    // unique phone per test to avoid clobbering the in-process rate limiter
    const phone = '+861' + Date.now().toString().slice(-10);
    const res = await postJson(app, { phone });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; mock: boolean };
    expect(body.ok).toBe(true);
    expect(typeof body.mock).toBe('boolean');
  });

  it('returns 400 with invalid phone format', async () => {
    const app = buildApp();
    const res = await postJson(app, { phone: 'not-e164' });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('validation');
  });

  it('returns 429 when rate-limited (same phone within cooldown)', async () => {
    const app = buildApp();
    const phone = '+862' + Date.now().toString().slice(-10);
    await postJson(app, { phone }); // first send
    const res2 = await postJson(app, { phone }); // second send within cooldown
    expect(res2.status).toBe(429);
    const body = (await res2.json()) as { error: string; cooldownMs: number };
    expect(body.error).toBe('rate_limited');
    expect(typeof body.cooldownMs).toBe('number');
  });
});
