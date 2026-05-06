/**
 * @occult/db barrel — re-exports the SQLite client, schema, JSON helpers, and seeding entrypoint.
 *
 * Sub-paths (also exported via `package.json#exports`):
 *   - `@occult/db/schema`     drizzle table definitions + `$inferSelect/Insert` types
 *   - `@occult/db/client`     `getDb()` / `closeDb()`
 *   - `@occult/db/json`       `parseJson` / `serializeJson`
 *   - `@occult/db/seed`       `ensureSeeded(db)`
 *   - `@occult/db/seed/<x>`   raw seed data (slips-v2, gua64, hexagrams, ...)
 */
export * from "./client";
export * from "./schema";
export * from "./json";
export * from "./seed";
