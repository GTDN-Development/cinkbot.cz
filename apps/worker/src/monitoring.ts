import { sql } from "drizzle-orm";
import type { Database } from "@cinkbot/db";

// The app's migration step can still be running during a rolling deploy.
// Never claim an invoice job against an incomplete schema.
export async function waitForSchema(ready: () => Promise<boolean>) {
  const deadline = Date.now() + 60_000;
  while (!(await ready().catch(() => false))) {
    if (Date.now() >= deadline) throw new Error("Worker database schema is not ready.");
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

export async function reportWorkerTick(db: Pick<Database, "execute">, issued: number) {
  const tick = { message: "Worker tick", completedAt: new Date().toISOString(), issued };
  // Keep the heartbeat independent of the metrics query. A failed
  // observation should never cause Graphile to replay the issuance task.
  try {
    const {
      rows: [queue],
    } = await db.execute<{
      oldestDueMailSeconds: number;
      exhaustedJobs: number;
      dueRecurring: number;
    }>(sql`
      select
        coalesce(floor(extract(epoch from now() - min(run_at) filter (
          where task_identifier = 'send_invoice_email' and run_at <= now()
            and (attempts < max_attempts or locked_at is not null)
        ))), 0)::int as "oldestDueMailSeconds",
        count(*) filter (where attempts >= max_attempts and locked_at is null)::int as "exhaustedJobs",
        (select count(*)::int from recurring_invoice
          where status = 'active' and (next_date < (now() at time zone 'Europe/Prague')::date or
              (next_date = (now() at time zone 'Europe/Prague')::date and
                coalesce(terms ->> 'sendTime', '00:00') <= to_char(now() at time zone 'Europe/Prague', 'HH24:MI')))
        ) as "dueRecurring"
      from graphile_worker.jobs
    `);
    const log = JSON.stringify({ ...tick, ...queue });
    if (queue.oldestDueMailSeconds >= 600 || queue.exhaustedJobs) console.warn(log);
    else console.info(log);
  } catch {
    console.warn(JSON.stringify({ ...tick, queueCheckFailed: true }));
  }
}

export function reportDeliveryProblem(status: "failed" | "unknown", count: number | null) {
  if (count) console.warn(JSON.stringify({ message: "Invoice delivery problem", status, count }));
}
