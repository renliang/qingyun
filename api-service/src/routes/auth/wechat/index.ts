import { Hono } from 'hono';
import crypto from 'node:crypto';
import { buildAuthorizeUrl } from '@occult/auth/wechat/oauth';

/**
 * GET /auth/wechat
 *
 * Public (no auth). Generates a signed-state wechat OAuth authorize URL and
 * 302-redirects the browser to it.
 *
 * 行为对齐 web/app/api/auth/wechat/route.ts：
 *   - 302: redirect to https://open.weixin.qq.com/connect/oauth2/authorize?...
 *   - 503 wechat_oauth_pending: buildAuthorizeUrl 抛错（通常是缺 WECHAT_* env）
 */
export const wechatRoute = new Hono();

wechatRoute.get('/', (c) => {
  const nonce = crypto.randomBytes(8).toString('hex');
  try {
    const url = buildAuthorizeUrl(nonce);
    return c.redirect(url, 302);
  } catch (err) {
    return c.json(
      {
        error: 'wechat_oauth_pending',
        message: '微信授权暂未开放，请稍后再试',
        detail: err instanceof Error ? err.message : String(err),
      },
      503,
    );
  }
});
