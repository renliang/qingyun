import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { SESSION_COOKIE_KEY } from '@occult/auth/session-keys';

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
