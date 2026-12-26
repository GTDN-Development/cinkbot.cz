import { and, eq, lt, sql } from "drizzle-orm";
import { currentReminderInvoice, getIssuedRevision, type Transaction } from "@cinkbot/core";
import type { Invoice } from "@cinkbot/core/invoice";
import { invoiceDelivery, organization, type Database } from "@cinkbot/db";
import { isInvoicePdf } from "@cinkbot/documents";
import type { DeliveryOutcome } from "./smtp.ts";

export type Delivery = typeof invoiceDelivery.$inferSelect;
export type Transport = {
  from: string;
  render: (invoice: Invoice) => Promise<Buffer>;
  send: (delivery: Delivery, invoice: Invoice, pdf: Buffer | null) => Promise<DeliveryOutcome>;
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

// Only one worker can claim a queued delivery, even when a job is replayed.
async function claim(db: Database | Transaction, id: string) {
  const [claimed] = await db
    .update(invoiceDelivery)
    .set({ status: "sending", startedAt: sql`now()` })
    .where(withStatus(id, "queued"))
    .returning();
  return claimed;
}

// Import tracking is internal to the profile. Neither the PDF renderer nor
// the mail transport needs the source account or its external record ID.
function deliveryInvoice({ importedFrom: _, ...invoice }: Invoice) {
  return invoice;
}

async function claimReminder(db: Database, { id, organizationId }: Delivery) {
  return db.transaction(async (tx) => {
    // Take the same profile lock as execute(). Check the balance after acquiring
    // it so a payment or correction cannot slip between this check and the claim.
    await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, organizationId))
      .for("no key update");
    const [queued] = await tx.select().from(invoiceDelivery).where(withStatus(id, "queued"));
    if (!queued) return;
    const invoice = await currentReminderInvoice(tx, queued);
    if (!invoice) {
      await tx.update(invoiceDelivery).set({ status: "cancelled" }).where(withStatus(id, "queued"));
      return;
    }

    // The original PDF and QR code can ask for more than the remaining balance.
    const delivery = await claim(tx, id);
    if (delivery) return { delivery, invoice: deliveryInvoice(invoice), pdf: null };
  });
}

async function claimInvoice(db: Database, queued: Delivery, transport: Transport) {
  const revision = await getIssuedRevision(db, {
    organizationId: queued.organizationId,
    id: queued.invoiceId,
    version: queued.version,
  });
  const invoice = deliveryInvoice(revision);
  const pdf = await transport.render(invoice);
  if (!isInvoicePdf(pdf)) throw new Error("Invalid invoice PDF.");
  const delivery = await claim(db, queued.id);
  if (delivery) return { delivery, invoice, pdf };
}

export async function deliverInvoice(
  db: Database,
  id: string,
  transport: Transport,
  lastAttempt: boolean
) {
  const [delivery] = await db.select().from(invoiceDelivery).where(withStatus(id, "queued"));
  if (!delivery) return;
  // The worker initializes SMTP lazily. Finish a configuration failure on
  // the last attempt instead of leaving the message queued until recovery.
  let sender: string | undefined;
  try {
    sender = transport.from;
  } catch {
    if (!lastAttempt) throw new Error("Invoice SMTP transport is unavailable.");
  }
  if (delivery.fromAddress !== sender) {
    await db.update(invoiceDelivery).set({ status: "failed" }).where(withStatus(id, "queued"));
    return;
  }

  let claimed;
  try {
    claimed =
      delivery.kind === "reminder"
        ? await claimReminder(db, delivery)
        : await claimInvoice(db, delivery, transport);
  } catch {
    // Don't put customer data, renderer details or SMTP replies into job logs.
    if (!lastAttempt)
      throw new Error(
        delivery.kind === "reminder"
          ? "Reminder balance is unavailable."
          : "Invoice attachment is unavailable."
      );
    await db.update(invoiceDelivery).set({ status: "failed" }).where(withStatus(id, "queued"));
    return;
  }

  if (!claimed) return;
  // Never hold a database transaction during SMTP.
  let outcome: DeliveryOutcome;
  try {
    outcome = await transport.send(claimed.delivery, claimed.invoice, claimed.pdf);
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
