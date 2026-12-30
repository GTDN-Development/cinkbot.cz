import { run } from "graphile-worker";
import { z } from "zod";
import {
  runRecurringInvoices,
  pruneApprovals,
  scheduleNotificationDigests,
  deliverNotificationDigest,
} from "@cinkbot/core";
import { createDatabase } from "@cinkbot/db";
import { databaseReady } from "@cinkbot/db/migrate";
import { convertInvoice } from "@cinkbot/documents";
import { deliverInvoice, recoverInterrupted, type Transport } from "./delivery.ts";
import { mailTransport } from "./smtp.ts";
import { sendDigest } from "./digest.ts";
import { reportWorkerTick, waitForSchema } from "./monitoring.ts";

// Issuing recurring invoices does not require an SMTP transport.
let mail: ReturnType<typeof mailTransport> | undefined;
const transport: Transport = {
  get from() {
    return (mail ??= mailTransport(process.env)).from;
  },
  send(...args) {
    return (mail ??= mailTransport(process.env)).send(...args);
  },
  async render(invoice) {
    const body = await convertInvoice({
      invoice,
      number: invoice.number,
      symbol: invoice.variableSymbol,
      totals: invoice.totals,
    });
    if (!body) throw new Error("Invoice PDF unavailable.");
    return Buffer.from(await new Response(body).arrayBuffer());
  },
};

const db = createDatabase(process.env.DATABASE_URL ?? "");
try {
  await waitForSchema(() => databaseReady(db));
  const runner = await run({
    pgPool: db.$client,
    concurrency: z.coerce
      .number()
      .int()
      .min(1)
      .max(16)
      .parse(process.env.WORKER_CONCURRENCY ?? 3),
    crontab: [
      "*/5 * * * * recover_invoice_email",
      "*/5 * * * * prune_approvals",
      "* * * * * issue_recurring_invoices",
      "*/10 * * * * send_notification_digests",
    ].join("\n"),
    taskList: {
      async prune_approvals() {
        await pruneApprovals(db);
      },
      async send_notification_digests() {
        await scheduleNotificationDigests(db);
      },
      async deliver_notification_digest(payload) {
        const job = z
          .strictObject({ memberId: z.string().min(1), day: z.iso.date() })
          .parse(payload);
        await deliverNotificationDigest(db, sendDigest, job);
      },
      async issue_recurring_invoices() {
        const issued = await runRecurringInvoices(db);
        await reportWorkerTick(db, issued);
      },
      async send_invoice_email(payload, { job }) {
        const { deliveryId } = z.strictObject({ deliveryId: z.uuid() }).parse(payload);
        await deliverInvoice(db, deliveryId, transport, job);
      },
      async recover_invoice_email() {
        await recoverInterrupted(db);
      },
    },
  });
  await runner.promise;
} finally {
  await db.$client.end();
}
