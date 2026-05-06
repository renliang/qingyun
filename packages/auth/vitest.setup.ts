/**
 * Auth test setup: change cwd to web/ so the shared SQLite db client
 * (which uses process.cwd() for both DATABASE_URL=file:./dev.db and
 * the migrations folder web/db/migrations-sqlite) resolves correctly.
 *
 * Transitional: once Task 6 splits db into packages/db, the db client
 * will own its path resolution and this can go away.
 *
 * Mirrors packages/core/vitest.setup.ts.
 */
import path from "node:path";

const webDir = path.resolve(__dirname, "../../web");
process.chdir(webDir);
