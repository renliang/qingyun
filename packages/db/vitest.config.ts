import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * @occult/db tests.
 *
 * Aliases (longest prefix first — Vite matches sequentially):
 *   - `@occult/db/seed/*` → packages/db/seed/*  (raw seed data files)
 *   - `@occult/db/*`      → packages/db/src/*   (client/schema/json/seed.ts)
 *   - `@occult/db`        → packages/db/src     (barrel)
 *   - `@occult/core`      → packages/core/src   (cross-pkg)
 *   - `server-only`       → core's stub (Next boundary marker, no-op in tests)
 *
 * Tests use DATABASE_URL=:memory: (vitest.setup.ts) — fresh in-memory SQLite,
 * no shared state with web/dev.db. Migrations are loaded from
 * packages/db/migrations-sqlite via import.meta.url (cwd-independent).
 */
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@occult\/db\/seed\/(.*)$/,
        replacement: path.resolve(__dirname, "seed") + "/$1",
      },
      {
        find: /^@occult\/db$/,
        replacement: path.resolve(__dirname, "src/index.ts"),
      },
      {
        find: /^@occult\/db\/(.*)$/,
        replacement: path.resolve(__dirname, "src") + "/$1",
      },
      {
        find: /^@occult\/core\/(.*)$/,
        replacement: path.resolve(__dirname, "../core/src") + "/$1",
      },
      {
        find: /^@occult\/core$/,
        replacement: path.resolve(__dirname, "../core/src/index.ts"),
      },
      {
        find: "server-only",
        replacement: path.resolve(
          __dirname,
          "../core/src/test-utils/server-only-stub.ts",
        ),
      },
    ],
  },
  test: {
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    // Tests share the @occult/db singleton client → serialize like core/auth.
    fileParallelism: false,
  },
});
