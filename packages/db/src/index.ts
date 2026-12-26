import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.ts";
import * as directory from "./directory.ts";
import * as invoices from "./invoices.ts";

export * from "./schema.ts";
export * from "./directory.ts";
export * from "./invoices.ts";

export function createDatabase(databaseUrl: string) {
  if (!databaseUrl.trim()) throw new Error("DATABASE_URL is required");

  const pool = new Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5000,
    // Keep established connections across short pauses between page views.
    idleTimeoutMillis: 60_000,
    keepAlive: true,
    allowExitOnIdle: true,
  });
  pool.on("connect", (client) => {
    client.on("error", (error: NodeJS.ErrnoException) => {
      console.error("A PostgreSQL connection failed", error.code);
    });
  });
  pool.on("error", (error: NodeJS.ErrnoException) => {
    console.error("An idle PostgreSQL connection failed", error.code);
  });
  return drizzle(pool, { schema: { ...schema, ...directory, ...invoices } });
}

export type Database = ReturnType<typeof createDatabase>;
