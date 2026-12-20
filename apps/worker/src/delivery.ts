import { and, eq, lt, sql } from "drizzle-orm";
import { getIssuedRevision } from "@cinkbot/core";
import type { Invoice } from "@cinkbot/core/invoice";
import { invoiceDelivery, type Database } from "@cinkbot/db";
import type { DeliveryOutcome } from "./smtp.ts";

export type Delivery = typeof invoiceDelivery.$inferSelect;
export type Transport = {
  from: string;
  render: (invoice: Invoice) => Promise<Buffer>;
  send: (delivery: Delivery, invoice: Invoice, pdf: Buffer) => Promise<DeliveryOutcome>;
};

function withStatus(id: string, status: Delivery["status"]) {
  return and(eq(invoiceDelivery.id, id), eq(invoiceDelivery.status, status));
}

// SMTP can accept a message just before the process dies. Do not send again
// if there is any uncertainty about that handoff.
export async function recoverInterrupted(db: Database) {
  await db
    .update(invoiceDelivery)
    .set({ status: "unknown" })
    .where(
      and(
        eq(invoiceDelivery.status, "sending"),
        lt(invoiceDelivery.startedAt, sql`now() - interval '10 minutes'`)
      )
    );
  // An exhausted job that never reached SMTP can safely be retried by the user.
  // Include pending retries and active final attempts in the live job check.
  await db
    .update(invoiceDelivery)
    .set({ status: "failed" })
    .where(
      and(
        eq(invoiceDelivery.status, "queued"),
        lt(invoiceDelivery.createdAt, sql`now() - interval '10 minutes'`),
        sql`not exists (
      select 1 from graphile_worker.jobs j
      where j.key = 'invoice-email:' || ${invoiceDelivery.id}::text
        and (j.locked_at is not null or j.attempts < j.max_attempts)
    )`
      )
    );
}

export async function deliverInvoice(
  db: Database,
  id: string,
  transport: Transport,
  lastAttempt: boolean
) {
  const [delivery] = await db.select().from(invoiceDelivery).where(withStatus(id, "queued"));
  if (!delivery) return;
  if (delivery.fromAddress !== transport.from) {
    await db.update(invoiceDelivery).set({ status: "failed" }).where(withStatus(id, "queued"));
    return;
  }

  let invoice: Invoice, pdf: Buffer;
  try {
    invoice = await getIssuedRevision(db, {
      organizationId: delivery.organizationId,
      id: delivery.invoiceId,
      version: delivery.version,
    });
    pdf = await transport.render(invoice);
  } catch {
    // Don't put customer data, renderer details or SMTP replies into job logs.
    if (!lastAttempt) throw new Error("Invoice attachment is unavailable.");
    await db.update(invoiceDelivery).set({ status: "failed" }).where(withStatus(id, "queued"));
    return;
  }

  // Claim the handoff after rendering. Only one worker can cross this boundary,
  // even when a job is replayed. Never hold a transaction during SMTP.
  const [claimed] = await db
    .update(invoiceDelivery)
    .set({ status: "sending", startedAt: sql`now()` })
    .where(withStatus(id, "queued"))
    .returning({ id: invoiceDelivery.id });
  if (!claimed) return;
  let outcome: DeliveryOutcome;
  try {
    outcome = await transport.send(delivery, invoice, pdf);
  } catch {
    outcome = "unknown";
  }
  if (outcome === "retry" && !lastAttempt) {
    await db
      .update(invoiceDelivery)
      .set({ status: "queued", startedAt: null })
      .where(withStatus(id, "sending"));
    throw new Error("Temporary SMTP rejection.");
  }
  await db
    .update(invoiceDelivery)
    .set({
      status: outcome === "retry" ? "failed" : outcome,
      sentAt: outcome === "sent" ? sql`now()` : null,
    })
    .where(withStatus(id, "sending"));
}
