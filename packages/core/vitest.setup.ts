/**
 * Core test setup: change cwd to web/ so the shared SQLite db client
 * (which uses process.cwd() for both DATABASE_URL=file:./dev.db and
 * the migrations folder web/db/migrations-sqlite) resolves correctly.
 *
 * This is a transitional shim: once Task 6 splits db into packages/db,
 * the db client will own its own path resolution and this can go away.
 */
import path from "node:path";

const webDir = path.resolve(__dirname, "../../web");
process.chdir(webDir);
