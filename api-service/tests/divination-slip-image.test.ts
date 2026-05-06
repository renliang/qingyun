import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { errorHandler } from '../src/middleware/error-handler.js';
import { slipImageRoute } from '../src/routes/divination/slip-image.js';

function buildApp() {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/divination/slip-image', slipImageRoute);
  return app;
}

describe('GET /divination/slip-image/:n', () => {
  it('returns 400 when n is not a number', async () => {
    const app = buildApp();
    const res = await app.request('/divination/slip-image/abc');
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('1-100');
  });

  it('returns 400 when n is 0', async () => {
    const app = buildApp();
    const res = await app.request('/divination/slip-image/0');
    expect(res.status).toBe(400);
  });

  it('returns 400 when n is 101', async () => {
    const app = buildApp();
    const res = await app.request('/divination/slip-image/101');
    expect(res.status).toBe(400);
  });

  it('returns PNG for valid slip number', async () => {
    const app = buildApp();
    const res = await app.request('/divination/slip-image/1');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toContain('max-age=86400');

    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.length).toBeGreaterThan(2000);
    // PNG signature: 89 50 4E 47
    expect(buf[0]).toBe(0x89);
    expect(buf[1]).toBe(0x50);
    expect(buf[2]).toBe(0x4e);
    expect(buf[3]).toBe(0x47);
  });

  it('returns PNG with valid category', async () => {
    const app = buildApp();
    const res = await app.request(
      `/divination/slip-image/1?category=${encodeURIComponent('综合运势')}`,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.length).toBeGreaterThan(2000);
    expect(buf[0]).toBe(0x89);
  });
});
