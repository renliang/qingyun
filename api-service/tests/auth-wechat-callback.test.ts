import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import { resetEnvCache } from '@occult/core/env';
import { wechatCallbackRoute } from '../src/routes/auth/wechat/callback.js';

/**
 * 与 auth-wechat.test.ts 同形：在 beforeEach 里塞一份完整 env baseline，
 * 因为 verifyState() 调用 getEnv()，没有 WECHAT_STATE_SECRET 会直接抛 zod 错误。
 *
 * 此处只测试 3 条无需 mock OAuth 的快速路径：400 missing state / 400 missing code /
 * 401 invalid state（bad signature）。302 redirect + DB insert 由 web 侧
 * web/app/api/auth/wechat/callback/route.test.ts 覆盖（保留至今）。
 */

const REQUIRED_ENV_KEYS = [
  'DATABASE_URL',
  'AI_GATEWAY_BASE_URL',
  'AI_GATEWAY_API_KEY',
  'AI_GATEWAY_MODEL',
  'WECHAT_APPID',
  'WECHAT_APPSECRET',
  'WECHAT_STATE_SECRET',
  'WECHAT_AES_KEY',
  'WECHAT_TPL_DAILY_FORTUNE',
  'WECHAT_TPL_REPORT_READY',
  'WECHAT_OA_REDIRECT_URI',
  'PUBLIC_BASE_URL',
  'SESSION_SECRET',
] as const;

const VALID_ENV: Record<string, string> = {
  DATABASE_URL: 'file:./dev.db',
  AI_GATEWAY_BASE_URL: 'https://api.ofox.ai/v1',
  AI_GATEWAY_API_KEY: 'ofx-x',
  AI_GATEWAY_MODEL: 'deepseek/deepseek-v4-pro',
  WECHAT_APPID: 'wxtest1234567890',
  WECHAT_APPSECRET: 'secret-test-only',
  WECHAT_STATE_SECRET: 'x'.repeat(44),
  WECHAT_AES_KEY: 'x'.repeat(44),
  WECHAT_TPL_DAILY_FORTUNE: 'tpl1',
  WECHAT_TPL_REPORT_READY: 'tpl2',
  WECHAT_OA_REDIRECT_URI: 'https://qingyun.example.com/api/auth/wechat/callback',
  PUBLIC_BASE_URL: 'https://qingyun.example.com',
  SESSION_SECRET: 'x'.repeat(86),
};

function buildApp(): Hono {
  const app = new Hono();
  app.route('/auth/wechat/callback', wechatCallbackRoute);
  return app;
}

describe('GET /auth/wechat/callback', () => {
  let snapshot: Record<string, string | undefined>;

  beforeEach(() => {
    snapshot = {};
    for (const k of REQUIRED_ENV_KEYS) snapshot[k] = process.env[k];
    for (const [k, v] of Object.entries(VALID_ENV)) process.env[k] = v;
    resetEnvCache();
  });

  afterEach(() => {
    for (const k of REQUIRED_ENV_KEYS) {
      if (snapshot[k] === undefined) delete process.env[k];
      else process.env[k] = snapshot[k];
    }
    resetEnvCache();
  });

  it('returns 400 when state is missing', async () => {
    const app = buildApp();
    const res = await app.request('/auth/wechat/callback?code=foo');
    expect(res.status).toBe(400);
    expect(await res.text()).toBe('missing state');
  });

  it('returns 400 when code is missing', async () => {
    const app = buildApp();
    const res = await app.request('/auth/wechat/callback?state=foo');
    expect(res.status).toBe(400);
    expect(await res.text()).toBe('missing code');
  });

  it('returns 401 when state is malformed', async () => {
    const app = buildApp();
    const res = await app.request('/auth/wechat/callback?state=garbage&code=foo');
    expect(res.status).toBe(401);
    expect(await res.text()).toMatch(/^invalid state:/);
  });

  it('returns 401 with bad_sig when state has wrong signature', async () => {
    const app = buildApp();
    // 3 parts but bad signature — exercises sig length / timingSafeEqual path
    const res = await app.request('/auth/wechat/callback?state=1.2.3&code=foo');
    expect(res.status).toBe(401);
    expect(await res.text()).toMatch(/invalid state:\s*(bad_sig|malformed)/);
  });
});
