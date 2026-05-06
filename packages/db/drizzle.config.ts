import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit config for @occult/db.
 *
 * - schema: ./src/schema.ts
 * - migrations: ./migrations-sqlite (committed; runtime auto-applies via getDb())
 * - DATABASE_URL fallback points at web/dev.db so `pnpm -F @occult/db db:generate`
 *   from the package dir picks up the same SQLite file the dev server uses.
 */
export default defineConfig({
  schema: "./src/schema.ts",
  out: "./migrations-sqlite",
  dialect: "sqlite",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "file:../../web/dev.db",
  },
});
