import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import { resetEnvCache } from '@occult/core/env';
import { wechatRoute } from '../src/routes/auth/wechat/index.js';

/**
 * @occult/core/env memoizes parsed env in a module-local cache. Mutating
 * process.env is not enough — we must call resetEnvCache() before/after each
 * test so getEnv() re-parses against the current process.env.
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
  app.route('/auth/wechat', wechatRoute);
  return app;
}

describe('GET /auth/wechat', () => {
  let snapshot: Record<string, string | undefined>;

  beforeEach(() => {
    snapshot = {};
    for (const k of REQUIRED_ENV_KEYS) snapshot[k] = process.env[k];
    resetEnvCache();
  });

  afterEach(() => {
    for (const k of REQUIRED_ENV_KEYS) {
      if (snapshot[k] === undefined) delete process.env[k];
      else process.env[k] = snapshot[k];
    }
    resetEnvCache();
  });

  it('returns 503 wechat_oauth_pending when WECHAT env missing', async () => {
    for (const k of REQUIRED_ENV_KEYS) delete process.env[k];
    resetEnvCache();

    const app = buildApp();
    const res = await app.request('/auth/wechat');
    expect(res.status).toBe(503);
    const body = (await res.json()) as {
      error: string;
      message: string;
      detail: string;
    };
    expect(body.error).toBe('wechat_oauth_pending');
    expect(body.message).toBe('微信授权暂未开放，请稍后再试');
    expect(typeof body.detail).toBe('string');
  });

  it('redirects 302 to wechat authorize url when env configured', async () => {
    for (const [k, v] of Object.entries(VALID_ENV)) process.env[k] = v;
    resetEnvCache();

    const app = buildApp();
    const res = await app.request('/auth/wechat');
    expect(res.status).toBe(302);
    const location = res.headers.get('location') ?? '';
    expect(location).toMatch(/^https:\/\/open\.weixin\.qq\.com\/connect\/oauth2\/authorize/);
    expect(location).toContain('appid=wxtest1234567890');
    expect(location).toContain('response_type=code');
    expect(location).toContain('scope=snsapi_userinfo');
    expect(location.endsWith('#wechat_redirect')).toBe(true);
  });
});
