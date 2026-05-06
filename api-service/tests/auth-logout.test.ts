import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { logoutRoute } from '../src/routes/auth/logout.js';

describe('POST/GET /auth/logout', () => {
  function buildApp(): Hono {
    const app = new Hono();
    app.route('/auth/logout', logoutRoute);
    return app;
  }

  for (const method of ['POST', 'GET'] as const) {
    it(`${method} clears qy_uid cookie and returns ok`, async () => {
      const app = buildApp();
      const res = await app.request('/auth/logout', {
        method,
        headers: { Cookie: 'qy_uid=foo' },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean };
      expect(body.ok).toBe(true);
      const setCookie = res.headers.get('set-cookie') ?? '';
      expect(setCookie).toMatch(/qy_uid=;/);
      expect(setCookie).toMatch(/Path=\//i);
      expect(setCookie).toMatch(/HttpOnly/i);
      expect(setCookie).toMatch(/SameSite=Lax/i);
    });
  }
});
