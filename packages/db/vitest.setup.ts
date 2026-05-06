/**
 * @occult/db test setup: use in-memory SQLite so tests don't touch web/dev.db
 * and don't leave WAL/SHM artifacts in the repo.
 *
 * The migrations folder is resolved by client.ts via import.meta.url (relative
 * to packages/db/src/), so this works from any cwd.
 */
process.env.DATABASE_URL = ":memory:";
