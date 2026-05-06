import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { todayRoute } from '../src/routes/fortune/today.js';
import { errorHandler } from '../src/middleware/error-handler.js';

function buildApp(): Hono {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/fortune/today', todayRoute);
  return app;
}

describe('GET /fortune/today', () => {
  it('returns 401 without qy_uid cookie', async () => {
    const app = buildApp();
    const res = await app.request('/fortune/today');
    expect(res.status).toBe(401);
  });

  it('returns 404 needs_profile when user has no default profile', async () => {
    const app = buildApp();
    const res = await app.request('/fortune/today', {
      headers: { Cookie: 'qy_uid=fortune-test-user-no-profile' },
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('needs_profile');
  });
});
