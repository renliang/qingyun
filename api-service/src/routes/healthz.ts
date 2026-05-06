import { Hono } from 'hono';

export const healthzRoute = new Hono();

healthzRoute.get('/', (c) =>
  c.json({ ok: true, service: 'api-service', ts: Date.now() }),
);
