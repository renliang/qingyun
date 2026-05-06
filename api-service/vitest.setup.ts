/**
 * Vitest setup — api-service.
 *
 * 用 :memory: SQLite 让 @occult/db/client 单例对每个 worker 进程独立。
 * 不影响不用 DB 的测试（healthz/middleware-auth/auth-logout/auth-phone-send-otp）。
 */
process.env.DATABASE_URL = ':memory:';
