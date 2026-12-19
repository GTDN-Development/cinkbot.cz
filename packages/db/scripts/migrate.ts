import { createDatabase } from "../src/index.ts";
import { migrateDatabase } from "../src/migrate.ts";

const db = createDatabase(process.env.DATABASE_URL ?? "");
try {
  await migrateDatabase(db);
} finally {
  await db.$client.end();
}
