import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@occult/core": path.resolve(__dirname, "src"),
      "@occult/auth": path.resolve(__dirname, "../auth/src"),
      // External web aliases referenced by moved code (cleaned up in Task 6 — db split).
      "@/lib/db": path.resolve(__dirname, "../../web/lib/db"),
      "@/db/seed": path.resolve(__dirname, "../../web/db/seed"),
      "@/app": path.resolve(__dirname, "../../web/app"),
      "@/types": path.resolve(__dirname, "../../web/types"),
      "server-only": path.resolve(__dirname, "src/test-utils/server-only-stub.ts"),
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    // Serialize test files: the moved profile tests share the SQLite dev.db
    // (transitional — Task 6 packages/db will isolate per-test in-memory db).
    fileParallelism: false,
  },
});
