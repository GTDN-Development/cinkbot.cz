import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { invoice, invoiceChange, invoicePayment as payment, user } from "@cinkbot/db";
import {
  invoicePayment,
  invoiceSettlement,
  paymentFields,
  type InvoiceSettlement,
} from "./invoice-payment.ts";
import {
  businessInput,
  defineOperation,
  OperationError,
  type Transaction,
  type Actor,
} from "./operations.ts";
import { pragueToday } from "./supplier-operations.ts";

const key = businessInput.extend({ id: z.uuid().describe("ID of the issued invoice.") });
const change = key.extend({
  version: invoicePayment.shape.version.describe("Current invoice revision."),
  paymentVersion: invoiceSettlement.shape.paymentVersion.describe(
    "Copy settlement.paymentVersion from the most recent read."
  ),
  requestId: z
    .uuid()
    .describe("New UUID for this action. Reuse it only to retry the same request."),
});
const record = change.extend({
  ...paymentFields.shape,
  note: paymentFields.shape.note.default(""),
});
const reverse = change.extend({
  paymentId: z.uuid().describe("Payment ID from list_invoice_payments."),
});
type Key = z.output<typeof key>;

// A payer can still hold an older PDF. Reusing its exact symbol on another
// invoice needs review even when the current account and amount both match.
export async function previousSymbolOwners(
  tx: Transaction,
  organizationId: string,
  symbols: string[]
) {
  if (!symbols.length) return [];
  const symbol = sql<string>`${invoiceChange.previousInvoice}->>'variableSymbol'`;
  return tx
    .selectDistinct({ id: invoiceChange.invoiceId, symbol })
    .from(invoiceChange)
    .where(
      and(
        eq(invoiceChange.organizationId, organizationId),
        eq(invoiceChange.type, "corrected"),
        inArray(symbol, symbols)
      )
    );
}

// Amounts are stored as positive integers for both directions of cash flow.
export const signedPayment = sql`case when ${payment.refund} then -${payment.amountHalere} else ${payment.amountHalere} end`;

export function paymentTotals(tx: Transaction, organizationId: string, scope?: SQL) {
  // A reversal must advance the version even when the previous balance is restored.
  const source = tx
    .select({
      invoiceId: payment.invoiceId,
      paymentCount:
        sql`count(*) filter (where ${payment.reversedAt} is null and not ${payment.refund})`.as(
          "payment_count"
        ),
      refundCount:
        sql`count(*) filter (where ${payment.reversedAt} is null and ${payment.refund})`.as(
          "refund_count"
        ),
      paidHalere:
        sql`coalesce(sum(${signedPayment}) filter (where ${payment.reversedAt} is null), 0)`
          .mapWith(Number)
          .as("paid_halere"),
      paymentVersion: sql`count(*) + count(${payment.reversedAt})`
        .mapWith(Number)
        .as("payment_version"),
    })
    .from(payment)
    .where(and(eq(payment.organizationId, organizationId), scope))
    .groupBy(payment.invoiceId)
    .as("payment_totals");
  const fields = {
    creditedHalere: invoice.creditedHalere,
    paidHalere: sql`coalesce(${source.paidHalere}, 0)`.mapWith(Number),
    paymentVersion: sql`(coalesce(${source.paymentVersion}, 0) + ${invoice.creditVersion})`.mapWith(
      Number
    ),
  };
  return { source, fields };
}

export function settlement(
  gross: number,
  {
    paidHalere,
    paymentVersion,
    creditedHalere = 0,
  }: Pick<InvoiceSettlement, "paidHalere" | "paymentVersion" | "creditedHalere">
): InvoiceSettlement {
  if (gross < 0)
    return {
      paymentVersion,
      paidHalere: 0,
      outstandingHalere: 0,
      overpaidHalere: 0,
      status: "credited",
    };
  const remaining = gross - creditedHalere - paidHalere;
  let status: InvoiceSettlement["status"];
  if (remaining < 0) status = "overpaid";
  else if (remaining > 0) status = paidHalere ? "partial" : "unpaid";
  else status = creditedHalere && !paidHalere ? "credited" : "paid";
  return {
    paymentVersion,
    ...(creditedHalere ? { creditedHalere } : {}),
    paidHalere,
    outstandingHalere: Math.max(0, remaining),
    overpaidHalere: Math.max(0, -remaining),
    status,
  };
}

export async function currentPaymentState(tx: Transaction, { organizationId, id }: Key) {
  const { source, fields: totals } = paymentTotals(tx, organizationId, eq(payment.invoiceId, id));
  const [row] = await tx
    .select({
      number: invoice.number,
      version: invoice.version,
      gross: invoice.grossHalere,
      totals,
    })
    .from(invoice)
    .leftJoin(source, eq(invoice.id, source.invoiceId))
    .where(and(eq(invoice.organizationId, organizationId), eq(invoice.id, id)));
  if (!row) throw new OperationError("not_found");
  if (!row.number) throw new OperationError("conflict");
  return { version: row.version, settlement: settlement(row.gross, row.totals) };
}

const reverser = alias(user, "reverser");
function history(tx: Transaction, { organizationId, id }: Key, paymentId?: string) {
  return tx
    .select({ entry: payment, name: user.name, reversedName: reverser.name })
    .from(payment)
    .leftJoin(user, eq(payment.userId, user.id))
    .leftJoin(reverser, eq(payment.reversedBy, reverser.id))
    .where(
      and(
        eq(payment.organizationId, organizationId),
        eq(payment.invoiceId, id),
        paymentId ? eq(payment.id, paymentId) : undefined
      )
    )
    .orderBy(desc(payment.createdAt), desc(payment.id));
}

function actorLabel(name: string | null, surface: string) {
  if (surface === "bank") return "Automaticky z bankovního avíza";
  return [
    name || "Uživatel",
    surface === "ui" ? "" : surface === "webmcp" ? "WebMCP" : surface.toUpperCase(),
  ]
    .filter(Boolean)
    .join(" · ");
}

function visible({ entry, name, reversedName }: Awaited<ReturnType<typeof history>>[number]) {
  const { id, invoiceId, version, amountHalere, paidOn, method, note } = entry;
  return {
    id,
    invoiceId,
    version,
    amountHalere,
    ...(entry.refund ? { refund: true } : {}),
    paidOn,
    method,
    note,
    createdAt: entry.createdAt.toISOString(),
    actor: actorLabel(name, entry.surface),
    ...(entry.surface === "bank" ? { autoMatched: true as const } : {}),
    reversedAt: entry.reversedAt?.toISOString() ?? null,
    reversedBy: entry.reversedSurface ? actorLabel(reversedName, entry.reversedSurface) : null,
  };
}

export async function paymentHistory(tx: Transaction, input: Key) {
  return (await history(tx, input)).map(visible);
}

export const listInvoicePayments = defineOperation({
  name: "list_invoice_payments",
  description:
    "Read payments, refunds and reversals on an issued invoice, including internal notes and its current balance in haléře.",
  permission: "invoice:payments:read",
  kind: "read",
  input: key,
  output: z.strictObject({
    version: invoicePayment.shape.version,
    settlement: invoiceSettlement,
    items: z.array(invoicePayment),
  }),
  async run({ tx }, input) {
    const balance = await currentPaymentState(tx, input);
    return { ...balance, items: await paymentHistory(tx, input) };
  },
});

// Authorization holds the profile write lock throughout the transaction. Check
// both kinds of receipt before comparing versions so a lost response is retryable.
async function prepare(tx: Transaction, input: z.output<typeof record> | z.output<typeof reverse>) {
  const requestHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const [previous] = await tx
    .select()
    .from(payment)
    .where(
      and(
        eq(payment.organizationId, input.organizationId),
        or(eq(payment.requestId, input.requestId), eq(payment.reverseRequestId, input.requestId))
      )
    );
  if (previous) {
    const hash = "paymentId" in input ? previous.reverseRequestHash : previous.requestHash;
    if (hash !== requestHash) throw new OperationError("conflict");
    return { previous } as const;
  }
  const { version, settlement } = await currentPaymentState(tx, input);
  if (version !== input.version || settlement.paymentVersion !== input.paymentVersion)
    throw new OperationError("conflict");
  return { requestHash, settlement } as const;
}

export const recordInvoicePayment = defineOperation({
  name: "record_invoice_payment",
  description:
    "Record money already received or refunded on the original invoice. Read its balance first. Does not transfer funds or change the issued revision.",
  permission: "invoice:payments:write",
  kind: "write",
  input: record,
  output: invoicePayment,
  run: (context, input) => recordPayment(context, input),
});

// Only the owner review of a received transfer may explicitly book a surplus.
export async function recordPayment(
  { tx, actor }: { tx: Transaction; actor: Actor | { userId: string; surface: "bank" } },
  input: z.output<typeof record>,
  reviewedTransfer = false
) {
  const receipt = await prepare(tx, input);
  let id = receipt.previous?.id;
  if (!receipt.previous) {
    const {
      organizationId,
      id: invoiceId,
      version,
      amountHalere,
      refund,
      paidOn,
      method,
      note,
      requestId,
    } = input;
    const limit = refund ? receipt.settlement.overpaidHalere : receipt.settlement.outstandingHalere;
    if (
      (amountHalere > limit && !(reviewedTransfer && !refund && limit > 0)) ||
      (!refund && !Number.isSafeInteger(receipt.settlement.paidHalere + amountHalere)) ||
      paidOn > pragueToday()
    )
      throw new OperationError("invalid_input");
    const [saved] = await tx
      .insert(payment)
      .values({
        organizationId,
        invoiceId,
        version,
        amountHalere,
        refund,
        paidOn,
        method,
        note,
        requestId,
        requestHash: receipt.requestHash,
        userId: actor.userId,
        surface: actor.surface ?? "ui",
      })
      .returning({ id: payment.id });
    id = saved.id;
  }
  const [row] = await history(tx, input, id);
  return visible(row);
}

export const reverseInvoicePayment = defineOperation({
  name: "reverse_invoice_payment",
  description:
    "Reverse one payment or refund in the invoice balance. Keeps its history and does not transfer funds.",
  permission: "invoice:payments:write",
  kind: "write",
  input: reverse,
  output: invoicePayment
    .pick({ id: true, invoiceId: true })
    .extend({ reversedAt: z.iso.datetime() }),
  async run({ tx, actor }, input) {
    const receipt = await prepare(tx, input);
    const { id: invoiceId, paymentId: id, organizationId } = input;
    if (receipt.previous?.reversedAt)
      return { id, invoiceId, reversedAt: receipt.previous.reversedAt.toISOString() };
    if (receipt.previous) throw new OperationError("conflict");
    const reversedAt = new Date();
    const target = and(
      eq(payment.organizationId, organizationId),
      eq(payment.invoiceId, invoiceId),
      eq(payment.id, id)
    );
    const [saved] = await tx
      .update(payment)
      .set({
        reversedAt,
        reversedBy: actor.userId,
        reversedSurface: actor.surface ?? "ui",
        reverseRequestId: input.requestId,
        reverseRequestHash: receipt.requestHash,
      })
      .where(
        and(
          target,
          isNull(payment.reversedAt),
          sql`${receipt.settlement.paidHalere}::numeric - (${signedPayment}) between 0 and ${Number.MAX_SAFE_INTEGER}`
        )
      )
      .returning({ id: payment.id });
    if (!saved) {
      const [exists] = await tx.select({ id: payment.id }).from(payment).where(target);
      throw new OperationError(exists ? "conflict" : "not_found");
    }
    return { id, invoiceId, reversedAt: reversedAt.toISOString() };
  },
});
