import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';

/**
 * Cookie key — must stay in sync with `SESSION_COOKIE_KEY` from
 * `@occult/auth/session`. Cannot import from there directly because that module
 * pulls in `server-only` + `next/headers` (Next.js-only). If the cookie name
 * ever changes, update both places.
 */
const SESSION_COOKIE_KEY = 'qy_uid';

declare module 'hono' {
  interface ContextVariableMap {
    userId: string;
  }
}

export const requireAuth: MiddlewareHandler = async (c, next) => {
  const uid = getCookie(c, SESSION_COOKIE_KEY);
  if (!uid) {
    return c.json({ error: 'unauthenticated' }, 401);
  }
  c.set('userId', uid);
  await next();
  return;
};
