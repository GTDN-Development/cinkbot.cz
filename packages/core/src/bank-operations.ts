import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { bankTransaction as bank, invoice, invoicePayment as payment } from "@cinkbot/db";
import { bankEntry, bankPageSize, bankStatus, transferFields, type BankEntry } from "./bank.ts";
import { listInvoiceBankAccounts } from "./invoice-operations.ts";
import {
  currentPaymentState,
  previousSymbolOwners,
  recordPayment,
} from "./invoice-payment-operations.ts";
import { businessInput, defineOperation, OperationError, type Transaction } from "./operations.ts";
import { pragueToday } from "./supplier-operations.ts";

export function testTransactionsEnabled() {
  return process.env.CINKBOT_TEST_TRANSACTIONS === "1";
}

function requireTestMode() {
  if (!testTransactionsEnabled()) throw new OperationError("access_denied");
}

type Context = Parameters<typeof listInvoiceBankAccounts.run>[0];
async function accounts(context: Context) {
  const { bankAccount, additionalBankAccounts } = await listInvoiceBankAccounts.run(context, {
    organizationId: context.business.id,
  });
  return [bankAccount, ...(additionalBankAccounts ?? [])].filter(Boolean);
}

const status = sql<BankEntry["status"]>`case
  when ${payment.reversedAt} is not null then 'reversed'
  when ${bank.paymentId} is not null then 'matched'
  when ${bank.reviewedAt} is not null then 'ignored'
  else 'pending' end`;

function receipts(tx: Transaction, organizationId: string, filter?: SQL) {
  return tx
    .select({
      id: bank.id,
      externalId: bank.externalId,
      account: bank.account,
      variableSymbol: bank.variableSymbol,
      amountHalere: bank.amountHalere,
      paidOn: bank.paidOn,
      reason: bank.reason,
      expectedHalere: bank.expectedHalere,
      paymentId: bank.paymentId,
      invoiceId: payment.invoiceId,
      invoiceNumber: invoice.number,
      status,
    })
    .from(bank)
    .leftJoin(
      payment,
      and(eq(bank.organizationId, payment.organizationId), eq(bank.paymentId, payment.id))
    )
    .leftJoin(
      invoice,
      and(eq(bank.organizationId, invoice.organizationId), eq(payment.invoiceId, invoice.id))
    )
    .where(and(eq(bank.organizationId, organizationId), eq(bank.source, "test"), filter));
}

async function entry(tx: Transaction, organizationId: string, id: string) {
  const [row] = await receipts(tx, organizationId, eq(bank.id, id));
  if (!row) throw new OperationError("not_found");
  return row;
}

export const readBankTransaction = defineOperation({
  name: "read_bank_transaction",
  description: "Open the transfer review directly from one notification.",
  permission: "bank:manage",
  kind: "read",
  input: businessInput.extend({ id: z.uuid() }),
  output: bankEntry,
  async run({ tx, business }, { id }) {
    requireTestMode();
    if (business.role !== "owner") throw new OperationError("access_denied");
    return entry(tx, business.id, id);
  },
});

export const listBankTransactions = defineOperation({
  name: "list_bank_transactions",
  description: "List incoming test transfers and review outcomes for the profile owner.",
  permission: "bank:manage",
  kind: "read",
  input: businessInput.extend({
    status: bankStatus.optional(),
    offset: z.int().min(0).max(2147483647).default(0),
  }),
  output: z.strictObject({
    accounts: z.array(z.string()),
    items: z.array(bankEntry),
    more: z.boolean(),
    pending: z.int().nonnegative(),
  }),
  async run(context, input) {
    requireTestMode();
    const { tx } = context;
    const items = await receipts(
      tx,
      input.organizationId,
      input.status ? eq(status, input.status) : undefined
    )
      .orderBy(desc(bank.createdAt), desc(bank.id))
      .limit(bankPageSize + 1)
      .offset(input.offset);
    const pending = await tx.$count(
      bank,
      and(
        eq(bank.organizationId, input.organizationId),
        eq(bank.source, "test"),
        isNull(bank.paymentId),
        isNull(bank.reviewedAt)
      )
    );
    return {
      items: items.slice(0, bankPageSize),
      more: items.length > bankPageSize,
      pending,
      accounts: await accounts(context),
    };
  },
});

const incoming = businessInput.extend(transferFields.shape);
type Transfer = z.output<typeof incoming>;
type Target = { invoiceId: string; version: number; paymentVersion: number };

async function classify(
  tx: Transaction,
  input: Transfer
): Promise<
  { reason: NonNullable<BankEntry["reason"]>; expectedHalere?: number } | { target: Target }
> {
  const { organizationId, variableSymbol, account, paidOn, amountHalere } = input;
  if (!variableSymbol) return { reason: "missing_symbol" };
  // Look at all issued originals, even settled ones. A reused symbol is ambiguous.
  const matches = await tx
    .select({
      id: invoice.id,
      method: invoice.paymentMethod,
      issueDate: invoice.issueDate,
      account: sql<string>`coalesce(${invoice.bankAccountOverride}, ${invoice.supplier} #>> '{fields,bankAccount}')`,
    })
    .from(invoice)
    .where(
      and(
        eq(invoice.organizationId, organizationId),
        eq(invoice.variableSymbol, variableSymbol),
        isNotNull(invoice.number),
        isNull(invoice.creditOfId)
      )
    )
    .limit(2);
  if (!matches.length) return { reason: "unknown_symbol" };
  if (matches.length > 1) return { reason: "ambiguous" };
  const [match] = matches;
  const previous = await previousSymbolOwners(tx, organizationId, [variableSymbol]);
  if (previous.some((row) => row.id !== match.id)) return { reason: "ambiguous" };
  if (match.method !== "bank") return { reason: "cash" };
  if (match.account !== account) return { reason: "account" };
  if (!match.issueDate || paidOn < match.issueDate) return { reason: "date" };
  const { version, settlement } = await currentPaymentState(tx, { organizationId, id: match.id });
  if (!settlement.outstandingHalere) return { reason: "settled" };
  const expectedHalere = settlement.outstandingHalere;
  if (amountHalere < expectedHalere) return { reason: "partial", expectedHalere };
  if (amountHalere > expectedHalere) return { reason: "overpayment", expectedHalere };
  return { target: { invoiceId: match.id, version, paymentVersion: settlement.paymentVersion } };
}

async function post(
  context: Context,
  transfer: z.output<typeof transferFields>,
  target: Target,
  reviewed: boolean
) {
  const saved = await recordPayment(
    context,
    {
      organizationId: context.business.id,
      id: target.invoiceId,
      version: target.version,
      paymentVersion: target.paymentVersion,
      amountHalere: transfer.amountHalere,
      paidOn: transfer.paidOn,
      method: "bank",
      note: "",
      requestId: randomUUID(),
    },
    reviewed
  );
  return saved.id;
}

export const importTestTransaction = defineOperation({
  name: "import_test_transaction",
  description: "Receive a simulated CZK transfer and post only an exact, unambiguous payment.",
  permission: "bank:manage",
  kind: "write",
  input: incoming,
  output: bankEntry,
  async run(context, input) {
    requireTestMode();
    const { tx, actor } = context;
    const { organizationId, externalId } = input;
    // execute holds the profile write lock. Receipt and payment commit together.
    const [existing] = await receipts(tx, organizationId, eq(bank.externalId, externalId));
    if (existing) {
      if (
        existing.account !== input.account ||
        existing.variableSymbol !== input.variableSymbol ||
        existing.amountHalere !== input.amountHalere ||
        existing.paidOn !== input.paidOn
      )
        throw new OperationError("conflict");
      return existing;
    }
    if (input.paidOn > pragueToday() || !(await accounts(context)).includes(input.account))
      throw new OperationError("invalid_input");
    const result = await classify(tx, input);
    const [saved] = await tx
      .insert(bank)
      .values({
        ...input,
        source: "test",
        userId: actor.userId,
        ...("target" in result
          ? { paymentId: await post(context, input, result.target, false) }
          : result),
      })
      .returning({ id: bank.id });
    return entry(tx, organizationId, saved.id);
  },
});

const reviewKey = businessInput.extend({ id: z.uuid() });
export const reviewBankTransaction = defineOperation({
  name: "review_bank_transaction",
  description:
    "Assign one pending receipt in full to an open invoice, or ignore it without posting.",
  permission: "bank:manage",
  kind: "write",
  input: z.discriminatedUnion("action", [
    reviewKey.extend({ action: z.literal("ignore") }),
    reviewKey.extend({
      action: z.literal("match"),
      invoiceId: z.uuid(),
      version: z.int().positive(),
      paymentVersion: z.int().nonnegative(),
    }),
  ]),
  output: bankEntry,
  async run(context, input) {
    requireTestMode();
    const { tx, actor } = context;
    const { organizationId, id } = input;
    const current = await entry(tx, organizationId, id);
    if (current.status !== "pending") {
      if (input.action === "ignore" && current.status === "ignored") return current;
      if (
        input.action === "match" &&
        current.status === "matched" &&
        current.invoiceId === input.invoiceId
      )
        return current;
      throw new OperationError("conflict");
    }
    const paymentId = input.action === "match" ? await post(context, current, input, true) : null;
    await tx
      .update(bank)
      .set({ paymentId, reviewedAt: new Date(), reviewedBy: actor.userId })
      .where(and(eq(bank.organizationId, organizationId), eq(bank.id, id)));
    return entry(tx, organizationId, id);
  },
});
