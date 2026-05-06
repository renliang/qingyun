import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * Auth package tests.
 *
 * Aliases use array form so longest prefix wins (Vite matches sequentially).
 * `@occult/db/seed/*` MUST come before `@occult/db/*`.
 *
 * `server-only` is mapped to core's stub (matches web/ + core/ test setups).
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
        find: /^@occult\/auth$/,
        replacement: path.resolve(__dirname, "src"),
      },
      {
        find: /^@occult\/auth\/(.*)$/,
        replacement: path.resolve(__dirname, "src") + "/$1",
      },
      {
        find: /^@occult\/core$/,
        replacement: path.resolve(__dirname, "../core/src"),
      },
      {
        find: /^@occult\/core\/(.*)$/,
        replacement: path.resolve(__dirname, "../core/src") + "/$1",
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
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    // wechat token-store.test.ts uses the shared dev.db — serialize like core.
    fileParallelism: false,
  },
});
