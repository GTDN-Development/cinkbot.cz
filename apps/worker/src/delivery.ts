import { and, eq, inArray, lt, sql } from "drizzle-orm";
import type { Job } from "graphile-worker";
import {
  currentReminderInvoice,
  deliveryCreditsCurrent,
  getIssuedRevision,
  type Transaction,
} from "@cinkbot/core";
import type { Invoice } from "@cinkbot/core/invoice";
import { invoiceDelivery, organization, type Database } from "@cinkbot/db";
import { isInvoicePdf } from "@cinkbot/documents";
import type { DeliveryOutcome } from "./smtp.ts";
import { reportDeliveryProblem } from "./monitoring.ts";

export type Delivery = typeof invoiceDelivery.$inferSelect;
type DeliveryJob = Pick<Job, "id" | "attempts" | "max_attempts" | "locked_by">;
export type Transport = {
  from: string;
  render: (invoice: Invoice) => Promise<Buffer>;
  send: (delivery: Delivery, invoice: Invoice, pdf: Buffer | null) => Promise<DeliveryOutcome>;
};

function withStatus(id: string, status: Delivery["status"]) {
  return and(eq(invoiceDelivery.id, id), eq(invoiceDelivery.status, status));
}

// Graphile normally keeps a crashed worker's lock for four hours. Only replace
// a job still waiting for its SMTP claim, with the original attempts deducted.
async function recoverQueued(db: Database) {
  const interrupted = sql`
    from ${invoiceDelivery} d
    join graphile_worker.jobs j on j.key = 'invoice-email:' || d.id::text
    where d.status = 'queued' and j.task_identifier = 'send_invoice_email'
      and j.locked_at < now() - interval '10 minutes'
      and j.attempts > 0 and j.attempts < j.max_attempts`;
  await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: string }>(sql`
      select j.id ${interrupted}
      order by j.locked_at, j.id
      limit 50 for update of d skip locked
    `);
    if (!rows.length) return;
    // Take a new snapshot after locking the deliveries. Another recovery may
    // have already replaced the job by the time we acquired a row lock.
    await tx.execute(sql`
      select graphile_worker.add_job(
        'send_invoice_email',
        json_build_object('deliveryId', d.id::text),
        max_attempts := j.max_attempts - j.attempts,
        job_key := j.key
      )
      ${interrupted}
      and ${inArray(
        sql`j.id`,
        rows.map((row) => row.id)
      )}
    `);
  });
}

// SMTP can accept a message just before the process dies. Do not send again
// if there is any uncertainty about that handoff.
export async function recoverInterrupted(db: Database) {
  const interrupted = await db
    .update(invoiceDelivery)
    .set({ status: "unknown" })
    .where(
      and(
        eq(invoiceDelivery.status, "sending"),
        lt(invoiceDelivery.startedAt, sql`now() - interval '10 minutes'`)
      )
    );
  reportDeliveryProblem("unknown", interrupted.rowCount);
  await recoverQueued(db);
  // Keep scheduled retries and a fresh final attempt. A crashed final attempt
  // that never claimed SMTP can safely be retried by the user.
  const abandoned = await db
    .update(invoiceDelivery)
    .set({ status: "failed" })
    .where(
      and(
        eq(invoiceDelivery.status, "queued"),
        lt(invoiceDelivery.createdAt, sql`now() - interval '10 minutes'`),
        sql`not exists (
          select 1 from graphile_worker.jobs j
          where j.key = 'invoice-email:' || ${invoiceDelivery.id}::text
            and (j.locked_at >= now() - interval '10 minutes' or j.attempts < j.max_attempts)
        )`
      )
    );
  reportDeliveryProblem("failed", abandoned.rowCount);
}

// A slow renderer can wake up after recovery. Lock first, then check ownership
// in a fresh snapshot so a replaced job cannot claim or finish the new one.
async function lockQueued(tx: Transaction, id: string, job: DeliveryJob) {
  const [queued] = await tx
    .select()
    .from(invoiceDelivery)
    .where(withStatus(id, "queued"))
    .for("update");
  // Even when another attempt is already sending, a stale success would
  // tell Graphile to delete its replacement if the job ID was reused.
  if (await ownsJob(tx, id, job)) return queued;
}

async function ownsJob(db: Database | Transaction, id: string, job: DeliveryJob) {
  const {
    rows: [current],
  } = await db.execute<Pick<DeliveryJob, "attempts" | "locked_by">>(sql`
    select attempts, locked_by from graphile_worker.jobs
    where id = ${job.id}::bigint and key = ${"invoice-email:" + id}
  `);
  if (!current) return false;
  // Graphile's own lock expiry can assign the same job ID to another worker.
  // Do not acknowledge that worker's attempt as successfully completed.
  if (current.attempts !== job.attempts || current.locked_by !== job.locked_by)
    throw new Error("Invoice job ownership changed.");
  return true;
}

async function failQueued(db: Database, id: string, job: DeliveryJob) {
  const failed = await db.transaction(async (tx) => {
    if (await lockQueued(tx, id, job))
      return tx.update(invoiceDelivery).set({ status: "failed" }).where(withStatus(id, "queued"));
  });
  if (failed) reportDeliveryProblem("failed", failed.rowCount);
}

async function claim(tx: Transaction, id: string) {
  const [claimed] = await tx
    .update(invoiceDelivery)
    .set({ status: "sending", startedAt: sql`clock_timestamp()` })
    .where(withStatus(id, "queued"))
    .returning();
  return claimed;
}

// Import tracking is internal to the profile. Neither the PDF renderer nor
// the mail transport needs the source account or its external record ID.
function deliveryInvoice({ importedFrom: _, ...invoice }: Invoice) {
  return invoice;
}

async function renderAttachment(db: Database, queued: Delivery, transport: Transport) {
  const revision = await getIssuedRevision(db, {
    organizationId: queued.organizationId,
    id: queued.invoiceId,
    version: queued.version,
  });
  const invoice = deliveryInvoice(revision);
  const pdf = await transport.render(invoice);
  if (!isInvoicePdf(pdf)) throw new Error("Invalid invoice PDF.");
  return { invoice, pdf };
}

async function claimDelivery(db: Database, row: Delivery, transport: Transport, job: DeliveryJob) {
  const { id, organizationId } = row;
  // Render the approved revision outside the lock. Reminders never attach
  // the original PDF or QR code, which can ask for more than the balance.
  const attachment = row.kind === "invoice" ? await renderAttachment(db, row, transport) : null;
  return db.transaction(async (tx) => {
    // Take the same profile lock as execute(). A credit or payment cannot
    // slip between the final review check and the SMTP claim.
    await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, organizationId))
      .for("no key update");
    const queued = await lockQueued(tx, id, job);
    if (!queued) return;
    const invoice = attachment?.invoice ?? (await currentReminderInvoice(tx, queued));
    if (!invoice || (attachment && !(await deliveryCreditsCurrent(tx, queued)))) {
      await tx.update(invoiceDelivery).set({ status: "cancelled" }).where(withStatus(id, "queued"));
      return;
    }

    const delivery = await claim(tx, id);
    if (delivery)
      return { delivery, invoice: deliveryInvoice(invoice), pdf: attachment?.pdf ?? null };
  });
}

export async function deliverInvoice(
  db: Database,
  id: string,
  transport: Transport,
  job: DeliveryJob
) {
  const lastAttempt = job.attempts >= job.max_attempts;
  const [delivery] = await db.select().from(invoiceDelivery).where(withStatus(id, "queued"));
  if (!delivery) {
    await ownsJob(db, id, job);
    return;
  }
  // The worker initializes SMTP lazily. Finish a configuration failure on
  // the last attempt instead of leaving the message queued until recovery.
  let sender: string | undefined;
  try {
    sender = transport.from;
  } catch {
    if (!lastAttempt) throw new Error("Invoice SMTP transport is unavailable.");
  }
  if (delivery.fromAddress !== sender) {
    await failQueued(db, id, job);
    return;
  }

  let claimed;
  try {
    claimed = await claimDelivery(db, delivery, transport, job);
  } catch {
    // Don't put customer data, renderer details or SMTP replies into job logs.
    if (!lastAttempt)
      throw new Error(
        delivery.kind === "reminder"
          ? "Reminder balance is unavailable."
          : "Invoice attachment is unavailable."
      );
    await failQueued(db, id, job);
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
  const status = outcome === "retry" ? "failed" : outcome;
  const finished = await db
    .update(invoiceDelivery)
    .set({
      status,
      sentAt: outcome === "sent" ? sql`now()` : null,
    })
    .where(withStatus(id, "sending"));
  if (status !== "sent") reportDeliveryProblem(status, finished.rowCount);
}
