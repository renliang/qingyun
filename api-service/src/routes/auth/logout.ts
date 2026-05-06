import { Hono } from 'hono';
import type { Context } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { shouldSecureCookie } from '@occult/auth/cookie-flags';

/**
 * POST/GET /auth/logout
 *
 * 清 qy_uid cookie 后回 JSON `{ ok: true }`。
 *
 * 与 Next 版 (web/app/api/auth/logout/route.ts) 行为差异：
 *   - Next 版返回 302 redirect → "/"，由浏览器/表单提交直接跟随
 *   - 这里 api-service 是纯 JSON API，由前端 fetch 后自行决定跳转
 *   - 同时支持 GET 与 POST，兼容历史 UI 中可能存在的 GET 直访
 *
 * NOTE: SESSION_COOKIE_KEY 这里硬编码为 'qy_uid'，因为 @occult/auth/session
 * 引入了 'server-only'，无法在 Hono 进程里加载。后续应抽出无 server-only 依赖
 * 的 @occult/auth/session-keys.ts 统一来源（与 src/middleware/auth.ts 同步迁移）。
 */
const SESSION_COOKIE_KEY = 'qy_uid';

const handler = (c: Context): Response => {
  deleteCookie(c, SESSION_COOKIE_KEY, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: shouldSecureCookie(),
  });
  return c.json({ ok: true });
};

export const logoutRoute = new Hono();

logoutRoute.post('/', handler);
logoutRoute.get('/', handler);
