import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { runMigrations } from "graphile-worker";
import type { Database } from "./index.ts";

const migrations = { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) };
const required = readMigrationFiles(migrations).at(-1);

// Require the release's own receipt. A newer additive migration must not
// make an older instance unhealthy during a rolling deployment.
export async function databaseReady(db: Pick<Database, "execute">) {
  if (!required) return false;
  // Only probe the new columns when there is a matching receipt. PostgreSQL
  // reports an error for has_column_privilege() on a pre-upgrade column.
  const { rows } = await db.execute<{ ready: boolean }>(sql`
    select has_table_privilege('invoice', 'select')
      and has_column_privilege('invoice_tag', 'palette_key', 'select')
      and has_column_privilege('invoice_delivery', 'credit_version', 'select')
      and has_column_privilege('supplier_settings', 'bank_account_labels', 'select')
      and to_regclass('graphile_worker.jobs') is not null as ready
    from drizzle.__drizzle_migrations
    where created_at = ${required.folderMillis} and hash = ${required.hash}
    limit 1
  `);
  return rows[0]?.ready === true;
}

export async function migrateDatabase(db: Database) {
  await migrate(db, migrations);
  // The app enqueues mail in the same transaction as its delivery record.
  // Provision add_job even if the worker has not started yet.
  await runMigrations({ pgPool: db.$client });
}
