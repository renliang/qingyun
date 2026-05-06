import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { classifyRoute } from '../src/routes/intent/classify.js';

function buildApp(): Hono {
  const app = new Hono();
  app.route('/intent/classify', classifyRoute);
  return app;
}

async function postJson(app: Hono, body: unknown): Promise<Response> {
  return app.request('/intent/classify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /intent/classify', () => {
  it('returns 400 on missing text', async () => {
    const app = buildApp();
    const res = await postJson(app, {});
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid_input');
  });

  it('returns 400 on too-long text', async () => {
    const app = buildApp();
    const res = await postJson(app, { text: 'x'.repeat(501) });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid_input');
  });

  it('classifies bazi keyword without LLM call', async () => {
    const app = buildApp();
    const res = await postJson(app, { text: '看看我的八字' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      intent: string;
      confidence: number;
      source: string;
    };
    expect(body.intent).toBe('bazi');
    expect(body.source).toBe('keyword');
    expect(body.confidence).toBe(1);
  });
});
