/**
 * Session cookie keys — Next-agnostic constants.
 *
 * Extracted from session.ts so api-service (Hono) and any other Node-only
 * consumer can import without triggering the `server-only` guard.
 */
export const SESSION_COOKIE_KEY = "qy_uid";
