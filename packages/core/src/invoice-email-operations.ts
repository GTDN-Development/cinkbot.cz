import { createHash } from "node:crypto";
import { and, count, desc, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { invoiceDelivery as delivery, supplierSettings, user } from "@cinkbot/db";
import {
  invoiceDelivery,
  invoiceEmailForm,
  invoiceEmailInput,
  type InvoiceDelivery,
} from "./invoice-email.ts";
import { getIssuedRevision } from "./invoice-operations.ts";
import { invoiceRecord, type Invoice } from "./invoice.ts";
import {
  businessInput,
  defineOperation,
  OperationError,
  type Actor,
  type Transaction,
} from "./operations.ts";

const recordKey = businessInput.extend({ id: z.uuid().describe("ID of the issued invoice.") });
const requestId = z.uuid().describe("Use a new UUID. Reuse it only to retry the same request.");
const sendInput = recordKey.extend({
  version: invoiceRecord.shape.version.describe("The current issued invoice version."),
  expectedFromAddress: invoiceDelivery.shape.fromAddress.describe(
    "Copy fromAddress from prepare_invoice_email. This checks the configured sender and cannot override it."
  ),
  requestId,
  ...invoiceEmailInput.shape,
});
const retryInput = recordKey.extend({
  deliveryId: z.uuid().describe("ID of the failed delivery to repeat unchanged."),
  requestId,
});

function fromAddress() {
  const result = invoiceDelivery.shape.fromAddress.safeParse(process.env.INVOICE_MAIL_FROM);
  return result.success ? result.data : "";
}

async function defaults(tx: Transaction, invoice: Invoice) {
  const [settings] = await tx
    .select({ email: supplierSettings.email, template: supplierSettings.emailTemplate })
    .from(supplierSettings)
    .where(eq(supplierSettings.organizationId, invoice.organizationId));
  return {
    replyTo: settings?.email || invoice.supplier.fields.email,
    template: settings?.template || "",
  };
}

const crowns = new Intl.NumberFormat("cs-CZ");
const day = new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague" });

function compose(invoice: Invoice, template: string) {
  // Format the two parts separately to retain every haléř for large totals.
  const digits = String(invoice.totals.grossHalere).padStart(3, "0");
  const fraction = digits.slice(-2);
  const amount =
    crowns.format(Number(digits.slice(0, -2))) +
    (fraction === "00" ? "" : "," + fraction) +
    "\u00a0Kč";
  const values: Record<string, string> = {
    "{číslo}": invoice.number!,
    "{částka}": amount,
    "{splatnost}": day.format(new Date(invoice.dueDate)),
  };
  const body = template.trim()
    ? template
    : "Dobrý den,\n\nv příloze posílám fakturu {číslo} na {částka} se splatností {splatnost}.\n\nS pozdravem\n" +
      invoice.supplier.fields.name;
  return body.replace(/\{(?:číslo|částka|splatnost)\}/g, (token) => values[token]);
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
    const { replyTo, template } = await defaults(tx, invoice);
    return {
      version: invoice.version,
      recipient: invoice.customer?.fields.email ?? "",
      subject: "Faktura " + invoice.number + " – " + invoice.supplier.fields.name,
      message: compose(invoice, template),
      replyTo,
      fromAddress: fromAddress(),
    };
  },
});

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
  return {
    id: row.id,
    invoiceId: row.invoiceId,
    version: row.version,
    recipient: row.recipient,
    subject: row.subject,
    message: row.message,
    replyTo: row.replyTo,
    fromAddress: row.fromAddress,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    sentAt: row.sentAt?.toISOString() ?? null,
    actor: [
      name || "Uživatel",
      row.surface === "ui" ? "" : row.surface === "webmcp" ? "WebMCP" : row.surface.toUpperCase(),
    ]
      .filter(Boolean)
      .join(" · "),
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

type MailRequest = z.output<typeof sendInput> | z.output<typeof retryInput>;

async function approvedMessage(tx: Transaction, input: MailRequest) {
  const { organizationId, id } = input;
  const from = fromAddress();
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
    if (original.status !== "failed" || original.fromAddress !== from)
      throw new OperationError("conflict");
    const { version, recipient, replyTo, subject, message } = original;
    // A retry sends the approved revision even after a later correction.
    await getIssuedRevision(tx, { organizationId, id, version });
    return {
      version,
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
  return { version, recipient, replyTo, subject, message, fromAddress: from, retryOf: null };
}

async function enqueue({ tx, actor }: { tx: Transaction; actor: Actor }, input: MailRequest) {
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
  // execute() serializes writes for the profile, including concurrent sends.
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
    "Queue an email with the PDF of the current issued version. Use the reviewed recipient, subject, plain-text message and Reply-To from prepare_invoice_email. Check list_invoice_emails for status.",
  kind: "write",
  permission: "invoice:send",
  input: sendInput,
  output: invoiceDelivery,
  run: enqueue,
});

export const retryInvoiceEmail = defineOperation({
  name: "retry_invoice_email",
  description:
    "Queue a failed email again with its original recipient, message and invoice revision. A delivery with unknown status cannot be retried this way.",
  kind: "write",
  permission: "invoice:send",
  input: retryInput,
  output: invoiceDelivery,
  run: enqueue,
});
