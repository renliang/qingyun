/**
 * Auth test setup: chdir to web/ so the SQLite client's default
 * `file:./dev.db` resolves to web/dev.db (the shared dev sqlite file).
 *
 * Migrations folder is now resolved by @occult/db itself via import.meta.url
 * (cwd-independent), so the chdir only affects DATABASE_URL fallback.
 *
 * Mirrors packages/core/vitest.setup.ts.
 */
import path from "node:path";

const webDir = path.resolve(__dirname, "../../web");
process.chdir(webDir);
