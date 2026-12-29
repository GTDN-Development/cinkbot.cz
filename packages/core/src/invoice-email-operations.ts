import { createHash, randomUUID } from "node:crypto";
import { and, count, desc, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import {
  invoice as invoices,
  invoiceDelivery as delivery,
  operationEvent,
  supplierSettings,
  user,
} from "@cinkbot/db";
import {
  invoiceDelivery,
  renderEmailTemplate,
  formatEmailAmount,
  invoiceEmailForm,
  invoiceEmailInput,
  invoiceReminderForm,
  type InvoiceDelivery,
} from "./invoice-email.ts";
import { getIssuedRevision } from "./invoice-operations.ts";
import { creditTitle, invoiceBankAccount, invoiceRecord, type Invoice } from "./invoice.ts";
import { currentPaymentState } from "./invoice-payment-operations.ts";
import { pragueToday } from "./supplier-operations.ts";
import {
  businessInput,
  defineOperation,
  OperationError,
  type Actor,
  type Transaction,
} from "./operations.ts";

const recordKey = businessInput.extend({ id: z.uuid().describe("ID of the issued invoice.") });
const requestId = z.uuid().describe("Use a new UUID. Reuse it only to retry the same request.");
const mailInput = recordKey.extend({
  version: invoiceRecord.shape.version.describe("The current issued invoice version."),
  expectedFromAddress: invoiceDelivery.shape.fromAddress.describe(
    "Copy fromAddress from the preparation step. This checks the configured sender and cannot override it."
  ),
  requestId,
  ...invoiceEmailInput.shape,
});
const sendInput = mailInput.extend({
  creditVersion: invoiceEmailForm.shape.creditVersion.describe(
    "Copy creditVersion whenever prepare_invoice_email returns it. Omit only if there are no credits."
  ),
});
const reminderInput = mailInput.extend({
  paymentVersion: invoiceReminderForm.shape.paymentVersion.describe(
    "Copy from prepare_invoice_reminder."
  ),
  outstandingHalere: invoiceReminderForm.shape.outstandingHalere.describe(
    "Confirm the exact remaining balance from prepare_invoice_reminder."
  ),
  lastReminderId: invoiceReminderForm.shape.lastReminderId.describe(
    "Copy the latest reminder ID from prepare_invoice_reminder, or null for the first reminder."
  ),
});
const retryInput = recordKey.extend({
  deliveryId: z.uuid().describe("ID of the failed delivery to repeat unchanged."),
  requestId,
});

export function invoiceFromAddress() {
  const result = invoiceDelivery.shape.fromAddress.safeParse(process.env.INVOICE_MAIL_FROM);
  return result.success ? result.data : "";
}

export function scheduledMailProblem(recipient: string, replyTo: string): string | null {
  if (!invoiceEmailInput.shape.recipient.safeParse(recipient).success)
    return "V kontaktech doplňte platný e-mail odběratele.";
  if (!invoiceEmailInput.shape.replyTo.safeParse(replyTo).success)
    return "Ve fakturačním profilu doplňte platný e-mail pro odpovědi.";
  if (!invoiceFromAddress())
    return "Odesílání faktur e-mailem není nastavené. Kontaktujte podporu.";
  return null;
}

async function defaults(tx: Transaction, invoice: Invoice) {
  const [settings] = await tx
    .select({
      email: supplierSettings.email,
      emailSubject: supplierSettings.emailSubject,
      emailTemplate: supplierSettings.emailTemplate,
      reminderSubject: supplierSettings.reminderSubject,
      reminderTemplate: supplierSettings.reminderTemplate,
    })
    .from(supplierSettings)
    .where(eq(supplierSettings.organizationId, invoice.organizationId));
  return {
    replyTo: settings?.email || invoice.supplier.fields.email,
    settings,
  };
}

// A credit does not change the original PDF revision. Review it separately,
// without exposing the payment ledger to a sender.
async function creditVersionFor(
  tx: Transaction,
  { organizationId, id }: z.output<typeof recordKey>
) {
  const [row] = await tx
    .select({ version: invoices.creditVersion })
    .from(invoices)
    .where(and(eq(invoices.organizationId, organizationId), eq(invoices.id, id)));
  if (!row) throw new OperationError("not_found");
  return row.version;
}

// Under the profile write lock, both manual retries and the worker compare
// the approval to the current credit history, independently of PDF revisions.
// An older delivery without a snapshot cannot prove approval of any credit.
export async function deliveryCreditsCurrent(tx: Transaction, row: typeof delivery.$inferSelect) {
  const current = await creditVersionFor(tx, {
    organizationId: row.organizationId,
    id: row.invoiceId,
  });
  return current === (row.creditVersion ?? 0);
}

function creditMessage(invoice: Invoice, creditVersion?: number) {
  if (creditVersion)
    return [
      "Dobrý den,",
      "v příloze posílám původní fakturu č. " +
        invoice.number +
        ". Částka na ní nezohledňuje pozdější opravné doklady ani dosavadní úhrady.",
      "S pozdravem\n" + invoice.supplier.fields.name,
    ].join("\n\n");
  if (invoice.credit) {
    return [
      "Dobrý den,",
      "v příloze posílám " +
        (invoice.supplier.fields.vatStatus === "payer"
          ? "opravný daňový doklad"
          : "storno fakturu") +
        " č. " +
        invoice.number +
        " k faktuře č. " +
        invoice.credit.originalNumber +
        ". Původní částka se snižuje o " +
        formatEmailAmount(-invoice.totals.grossHalere) +
        ".",
      "S pozdravem\n" + invoice.supplier.fields.name,
    ].join("\n\n");
  }
}

function templateData(invoice: Invoice, amountHalere: number) {
  return {
    number: invoice.number!,
    dueDate: invoice.dueDate,
    amountHalere,
    supplierName: invoice.supplier.fields.name,
    bankAccount: invoice.paymentMethod === "bank" ? invoiceBankAccount(invoice) : "",
    variableSymbol: invoice.variableSymbol,
  };
}

async function invoiceEmail(tx: Transaction, invoice: Invoice) {
  const { replyTo, settings } = await defaults(tx, invoice);
  // Keep dedicated corrective wording even when the owner customizes ordinary invoices.
  const creditVersion = await creditVersionFor(tx, invoice);
  const message = creditMessage(invoice, creditVersion);
  return {
    version: invoice.version,
    ...(creditVersion ? { creditVersion } : {}),
    recipient: invoice.customer?.fields.email ?? "",
    ...(message
      ? {
          subject:
            (invoice.credit ? creditTitle(invoice) : "Faktura") +
            " " +
            invoice.number +
            " – " +
            invoice.supplier.fields.name,
          message,
        }
      : renderEmailTemplate(
          "invoice",
          settings?.emailSubject ?? "",
          settings?.emailTemplate ?? "",
          templateData(invoice, invoice.totals.grossHalere)
        )),
    replyTo,
    fromAddress: invoiceFromAddress(),
  };
}

export const prepareInvoiceEmail = defineOperation({
  name: "prepare_invoice_email",
  description:
    "Prepare the recipient, subject and message for the current issued version without sending it. A blank From or Reply-To requires configuration.",
  kind: "read",
  permission: "invoice:send",
  input: recordKey,
  output: invoiceEmailForm,
  async run({ tx }, input) {
    const invoice = await getIssuedRevision(tx, input);
    return invoiceEmail(tx, invoice);
  },
});

// execute() and the mail worker both lock the profile before checking the
// revision and payment ledger. A reversal invalidates the review even when
// the resulting amount is the same.
async function reminderBalance(tx: Transaction, invoice: Invoice) {
  if (invoice.credit || !invoice.dueDate || invoice.dueDate >= pragueToday()) return null;
  const { settlement: balance } = await currentPaymentState(tx, invoice);
  return balance.outstandingHalere ? balance : null;
}

async function reminderHistory(
  tx: Transaction,
  { organizationId, id }: z.output<typeof recordKey>
) {
  const scope = and(
    eq(delivery.organizationId, organizationId),
    eq(delivery.invoiceId, id),
    eq(delivery.kind, "reminder")
  );
  const [last] = await tx
    .select({
      id: delivery.id,
      status: delivery.status,
      sentAt: delivery.sentAt,
      createdAt: delivery.createdAt,
    })
    .from(delivery)
    .where(scope)
    .orderBy(desc(delivery.createdAt), desc(delivery.id))
    .limit(1);
  const [sent] = await tx
    .select({ total: count() })
    .from(delivery)
    .where(and(scope, eq(delivery.status, "sent")));
  return {
    lastReminderId: last?.id ?? null,
    lastReminderAt: (last?.sentAt ?? last?.createdAt)?.toISOString() ?? null,
    lastReminderStatus: last?.status ?? null,
    reminderCount: sent.total,
  };
}

export const prepareInvoiceReminder = defineOperation({
  name: "prepare_invoice_reminder",
  description:
    "Prepare a plain-text reminder for an overdue issued invoice with a positive balance. Check for recent or uncertain deliveries before sending. No PDF is attached.",
  kind: "read",
  permission: "invoice:remind",
  input: recordKey,
  output: invoiceReminderForm,
  async run({ tx }, input) {
    const invoice = await getIssuedRevision(tx, input);
    const balance = await reminderBalance(tx, invoice);
    if (!balance) throw new OperationError("conflict");
    const { replyTo, settings } = await defaults(tx, invoice);
    return {
      version: invoice.version,
      paymentVersion: balance.paymentVersion,
      outstandingHalere: balance.outstandingHalere,
      recipient: invoice.customer?.fields.email ?? "",
      ...renderEmailTemplate(
        "reminder",
        settings?.reminderSubject ?? "",
        settings?.reminderTemplate ?? "",
        templateData(invoice, balance.outstandingHalere)
      ),
      fromAddress: invoiceFromAddress(),
      replyTo,
      ...(await reminderHistory(tx, input)),
    };
  },
});

async function matchesReview(
  tx: Transaction,
  invoice: Invoice,
  review: {
    paymentVersion: number | null;
    outstandingHalere: number | null;
  }
) {
  const current = await reminderBalance(tx, invoice);
  return (
    !!current &&
    current.paymentVersion === review.paymentVersion &&
    current.outstandingHalere === review.outstandingHalere
  );
}

// Only called for an already queued reminder, immediately before the SMTP claim.
export async function currentReminderInvoice(tx: Transaction, row: typeof delivery.$inferSelect) {
  if (row.kind !== "reminder") return null;
  const invoice = await getIssuedRevision(tx, {
    organizationId: row.organizationId,
    id: row.invoiceId,
  });
  if (row.version !== invoice.version || !(await matchesReview(tx, invoice, row))) return null;
  const { replyTo } = await defaults(tx, invoice);
  return row.replyTo === replyTo ? invoice : null;
}

function deliveries(tx: Transaction) {
  return tx
    .select({ row: delivery, name: user.name })
    .from(delivery)
    .leftJoin(user, eq(delivery.userId, user.id));
}

function visible({
  row,
  name,
}: {
  row: typeof delivery.$inferSelect;
  name: string | null;
}): InvoiceDelivery {
  const channel =
    row.surface === "ui" ? "" : row.surface === "webmcp" ? "WebMCP" : row.surface.toUpperCase();
  return {
    id: row.id,
    invoiceId: row.invoiceId,
    version: row.version,
    kind: row.kind,
    ...(row.creditVersion ? { creditVersion: row.creditVersion } : {}),
    paymentVersion: row.paymentVersion,
    outstandingHalere: row.outstandingHalere,
    recipient: row.recipient,
    subject: row.subject,
    message: row.message,
    replyTo: row.replyTo,
    fromAddress: row.fromAddress,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    sentAt: row.sentAt?.toISOString() ?? null,
    ...(row.bouncedAt ? { bouncedAt: row.bouncedAt.toISOString() } : {}),
    actor:
      row.surface === "scheduler"
        ? "Automaticky podle šablony"
        : [name || "Uživatel", channel].filter(Boolean).join(" · "),
    retryOf: row.retryOf,
  };
}

export const listInvoiceEmails = defineOperation({
  name: "list_invoice_emails",
  description: "List delivery requests for all issued revisions of an invoice, newest first.",
  kind: "read",
  permission: "invoice:emails:read",
  input: recordKey,
  output: z.strictObject({ items: z.array(invoiceDelivery) }),
  async run({ tx }, input) {
    await getIssuedRevision(tx, input);
    const rows = await deliveries(tx)
      .where(
        and(eq(delivery.organizationId, input.organizationId), eq(delivery.invoiceId, input.id))
      )
      .orderBy(desc(delivery.createdAt), desc(delivery.id));
    return { items: rows.map(visible) };
  },
});

type MailRequest =
  z.output<typeof sendInput> | z.output<typeof retryInput> | z.output<typeof reminderInput>;

async function approvedMessage(tx: Transaction, input: MailRequest) {
  const { organizationId, id } = input;
  const from = invoiceFromAddress();
  if (!from) throw new OperationError("invalid_input");

  if ("deliveryId" in input) {
    const [original] = await tx
      .select()
      .from(delivery)
      .where(
        and(
          eq(delivery.organizationId, organizationId),
          eq(delivery.invoiceId, id),
          eq(delivery.id, input.deliveryId)
        )
      );
    if (!original) throw new OperationError("not_found");
    if (
      original.kind !== "invoice" ||
      original.status !== "failed" ||
      original.fromAddress !== from ||
      !(await deliveryCreditsCurrent(tx, original))
    )
      throw new OperationError("conflict");
    const { version, recipient, replyTo, subject, message } = original;
    // A retry sends the approved revision even after a later correction.
    await getIssuedRevision(tx, { organizationId, id, version });
    return {
      version,
      creditVersion: original.creditVersion ?? 0,
      recipient,
      replyTo,
      subject,
      message,
      fromAddress: from,
      retryOf: original.id,
    };
  }

  const invoice = await getIssuedRevision(tx, { organizationId, id });
  if (input.version !== invoice.version) throw new OperationError("conflict");
  const { replyTo } = await defaults(tx, invoice);
  if (input.replyTo !== replyTo || input.expectedFromAddress !== from)
    throw new OperationError("conflict");
  const { version, recipient, subject, message } = input;
  if ("paymentVersion" in input) {
    if (!(await matchesReview(tx, invoice, input))) throw new OperationError("conflict");
    const history = await reminderHistory(tx, input);
    if (history.lastReminderId !== input.lastReminderId) throw new OperationError("conflict");
    if (history.lastReminderStatus === "queued" || history.lastReminderStatus === "sending")
      throw new OperationError("duplicate");
    return {
      version,
      recipient,
      replyTo,
      subject,
      message,
      fromAddress: from,
      retryOf: null,
      kind: "reminder" as const,
      paymentVersion: input.paymentVersion,
      outstandingHalere: input.outstandingHalere,
    };
  }
  const creditVersion = input.creditVersion ?? 0;
  if (creditVersion !== (await creditVersionFor(tx, input))) throw new OperationError("conflict");
  return {
    version,
    creditVersion,
    recipient,
    replyTo,
    subject,
    message,
    fromAddress: from,
    retryOf: null,
  };
}

type MailActor = Actor | { userId: string; surface: "scheduler" };

async function enqueue({ tx, actor }: { tx: Transaction; actor: MailActor }, input: MailRequest) {
  const { organizationId, id: invoiceId, requestId } = input;
  const requestHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  // On a network retry return the existing receipt, even if the invoice or
  // profile settings have since changed. Never create a second job for it.
  const [prior] = await deliveries(tx).where(
    and(eq(delivery.organizationId, organizationId), eq(delivery.requestId, requestId))
  );
  if (prior) {
    if (prior.row.requestHash !== requestHash) throw new OperationError("conflict");
    return visible(prior);
  }

  const approved = await approvedMessage(tx, input);
  // Both execute() and scheduled issuance hold the profile write lock.
  const [recent] = await tx
    .select({ total: count() })
    .from(delivery)
    .where(
      and(
        eq(delivery.organizationId, organizationId),
        gte(delivery.createdAt, sql`now() - interval '24 hours'`)
      )
    );
  if (recent.total >= 100) throw new OperationError("rate_limited");

  const [created] = await tx
    .insert(delivery)
    .values({
      ...approved,
      organizationId,
      invoiceId,
      requestId,
      requestHash,
      userId: actor.userId,
      surface: actor.surface ?? "ui",
    })
    .onConflictDoNothing()
    .returning();
  if (!created) throw new OperationError("duplicate");
  await tx.execute(sql`
    select graphile_worker.add_job(
      'send_invoice_email',
      json_build_object('deliveryId', ${created.id}::text),
      max_attempts := 5,
      job_key := 'invoice-email:' || ${created.id}::text
    )
  `);
  const [author] = await tx.select({ name: user.name }).from(user).where(eq(user.id, actor.userId));
  return visible({ row: created, name: author?.name ?? null });
}

export const sendInvoiceEmail = defineOperation({
  name: "send_invoice_email",
  description:
    "Queue the current PDF with the reviewed recipient, subject, plain-text message, Reply-To and any creditVersion from prepare_invoice_email. After a conflict, prepare and review again. Check list_invoice_emails for status.",
  kind: "write",
  permission: "invoice:send",
  input: sendInput,
  output: invoiceDelivery,
  run: enqueue,
});

// Internal only. The caller has just issued this occurrence under the profile
// lock. Its receipt, job and audit must commit or roll back with that invoice.
export async function enqueueScheduledInvoice(tx: Transaction, invoice: Invoice, userId: string) {
  if (!invoice.number || !invoice.dueDate) throw new OperationError("invalid_input");
  const { fromAddress, ...form } = await invoiceEmail(tx, invoice);
  // Expanding a valid saved template can exceed the delivery limits.
  const input = sendInput.safeParse({
    organizationId: invoice.organizationId,
    id: invoice.id,
    requestId: randomUUID(),
    expectedFromAddress: fromAddress,
    ...form,
  });
  if (!input.success) throw new OperationError("invalid_input");
  const actor = { userId, surface: "scheduler" as const };
  const receipt = await enqueue({ tx, actor }, input.data);
  await tx.insert(operationEvent).values({
    id: randomUUID(),
    organizationId: invoice.organizationId,
    ...actor,
    operation: sendInvoiceEmail.name,
    recordId: receipt.id,
  });
  return receipt;
}

export const sendInvoiceReminder = defineOperation({
  name: "send_invoice_reminder",
  description:
    "Queue an explicit overdue payment reminder without a PDF. Use the reviewed recipient, text, sender, balance and last reminder ID from prepare_invoice_reminder. Recheck the invoice after a conflict.",
  kind: "write",
  permission: "invoice:remind",
  input: reminderInput,
  output: invoiceDelivery,
  run: enqueue,
});

export const retryInvoiceEmail = defineOperation({
  name: "retry_invoice_email",
  description:
    "Queue a failed invoice PDF again with its original recipient, message and revision. After a new credit or cancellation, use prepare_invoice_email to review a fresh message. Reminders require a fresh review. Unknown deliveries cannot be retried this way.",
  kind: "write",
  permission: "invoice:send",
  input: retryInput,
  output: invoiceDelivery,
  run: enqueue,
});
