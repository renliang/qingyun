import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * Auth package tests.
 *
 * Cross-package aliases reflect the transitional reality of Plan A:
 *   - `@/lib/db/*`     → web/lib/db (until Task 6 extracts packages/db)
 *   - `server-only`    → core's stub (matches web/ + core/ test setups)
 *   - `@occult/core`   → core/src (workspace dep)
 *
 * `vitest.setup.ts` chdir's to web/ so the shared SQLite client
 * (DATABASE_URL=file:./dev.db, migrations folder web/db/migrations-sqlite)
 * resolves relative paths correctly. Matches packages/core/vitest.setup.ts.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@occult/auth": path.resolve(__dirname, "src"),
      "@occult/core": path.resolve(__dirname, "../core/src"),
      "@/lib/db": path.resolve(__dirname, "../../web/lib/db"),
      "@/db/seed": path.resolve(__dirname, "../../web/db/seed"),
      "server-only": path.resolve(
        __dirname,
        "../core/src/test-utils/server-only-stub.ts",
      ),
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    // wechat token-store.test.ts uses the shared dev.db — serialize like core.
    fileParallelism: false,
  },
});
