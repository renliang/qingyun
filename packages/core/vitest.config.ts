import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * Aliases use array notation so longest prefix wins (Vite matches sequentially):
 * `@occult/db/seed/*` MUST come before `@occult/db/*` to dispatch seed data files
 * to packages/db/seed/, not packages/db/src/.
 */
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@occult\/db\/seed\/(.*)$/,
        replacement: path.resolve(__dirname, "../db/seed") + "/$1",
      },
      {
        find: /^@occult\/db$/,
        replacement: path.resolve(__dirname, "../db/src/index.ts"),
      },
      {
        find: /^@occult\/db\/(.*)$/,
        replacement: path.resolve(__dirname, "../db/src") + "/$1",
      },
      {
        find: /^@occult\/core\/(.*)$/,
        replacement: path.resolve(__dirname, "src") + "/$1",
      },
      {
        find: /^@occult\/core$/,
        replacement: path.resolve(__dirname, "src"),
      },
      {
        find: /^@occult\/auth\/(.*)$/,
        replacement: path.resolve(__dirname, "../auth/src") + "/$1",
      },
      {
        find: /^@occult\/auth$/,
        replacement: path.resolve(__dirname, "../auth/src"),
      },
      { find: "@/app", replacement: path.resolve(__dirname, "../../web/app") },
      { find: "@/types", replacement: path.resolve(__dirname, "../../web/types") },
      {
        find: "server-only",
        replacement: path.resolve(__dirname, "src/test-utils/server-only-stub.ts"),
      },
    ],
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    // Serialize: tests share the SQLite dev.db via @occult/db client.
    fileParallelism: false,
  },
});
