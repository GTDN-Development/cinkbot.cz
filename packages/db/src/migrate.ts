import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { runMigrations } from "graphile-worker";
import type { Database } from "./index.ts";

export async function migrateDatabase(db: Database) {
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
  });
  // The app enqueues mail in the same transaction as its delivery record.
  // Provision add_job even if the worker has not started yet.
  await runMigrations({ pgPool: db.$client });
}
