import { sql, type SQLWrapper } from "drizzle-orm";
import type { Transaction } from "./operations.ts";

// Fetch several independently ordered, limited lists in one round trip. Use
// only JSON-ready columns with SQL aliases matching the row keys: Drizzle's
// per-column decoders do not run inside json_agg.
export async function readLists<T extends Record<string, SQLWrapper & PromiseLike<unknown[]>>>(
  tx: Transaction,
  lists: T
) {
  const columns = Object.entries(lists).map(
    ([key, query]) =>
      sql`(select coalesce(json_agg(hit), '[]'::json) from ${query} as hit) as ${sql.identifier(key)}`
  );
  const { rows } = await tx.execute<{ [K in keyof T]: Awaited<T[K]> }>(
    sql`select ${sql.join(columns, sql`, `)}`
  );
  return rows[0];
}
