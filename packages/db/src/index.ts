import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.ts";

export * from "./schema.ts";

export function createDatabase(databaseUrl: string) {
  if (!databaseUrl.trim()) throw new Error("DATABASE_URL is required");

  const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  pool.on("error", (error: NodeJS.ErrnoException) => {
    console.error("An idle PostgreSQL connection failed", error.code);
  });
  return drizzle(pool, { schema });
}

export type Database = ReturnType<typeof createDatabase>;
