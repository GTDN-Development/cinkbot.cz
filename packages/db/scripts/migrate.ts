import { createDatabase } from "../src/index.ts";
import { migrateDatabase } from "../src/migrate.ts";

const db = createDatabase(process.env.DATABASE_URL ?? "");
try {
  await migrateDatabase(db);
  // Report the database receipt so a deploy can be checked without a public DB port.
  const { rows } = await db.$client.query<{ created_at: string; hash: string }>(
    "select created_at, hash from drizzle.__drizzle_migrations order by created_at desc limit 1"
  );
  const latest = rows[0];
  if (latest) console.info("Database migration", latest.created_at, latest.hash);
} finally {
  await db.$client.end();
}
