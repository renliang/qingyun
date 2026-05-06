import { describe, it, expect } from 'vitest';
import { buildTestApp } from './helpers.js';

describe('GET /healthz', () => {
  it('returns ok=true', async () => {
    const app = buildTestApp();
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; service: string };
    expect(body.ok).toBe(true);
    expect(body.service).toBe('api-service');
  });
});
