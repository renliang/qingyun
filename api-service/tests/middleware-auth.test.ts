import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { requireAuth } from '../src/middleware/auth.js';

describe('requireAuth', () => {
  const app = new Hono();
  app.use('/protected/*', requireAuth);
  app.get('/protected/me', (c) => c.json({ user_id: c.get('userId') }));

  it('rejects without cookie', async () => {
    const res = await app.request('/protected/me');
    expect(res.status).toBe(401);
  });

  it('accepts with valid qy_uid cookie', async () => {
    const res = await app.request('/protected/me', {
      headers: { Cookie: 'qy_uid=test-user-123' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user_id: string };
    expect(body.user_id).toBe('test-user-123');
  });
});
