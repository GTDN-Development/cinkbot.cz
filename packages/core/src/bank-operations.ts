import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  bankReopening,
  bankTransaction as bank,
  invoice,
  invoicePayment as payment,
} from "@cinkbot/db";
import {
  bankEntry,
  mailBanks,
  bankPageSize,
  bankStatus,
  bankSuggestion,
  discrepancy,
  transferFields,
  type BankEntry,
} from "./bank.ts";
import { bankMailDomain, listBankBalances } from "./bank-connections.ts";
import { accountKey, accountSpellings } from "./bank-account.ts";
import { listInvoiceAccountChoices } from "./invoice-operations.ts";
import { bankAccountLabels } from "./supplier.ts";
import {
  currentPaymentState,
  paymentTotals,
  reverseInvoicePayment,
  previousSymbolOwners,
  recordPayment,
} from "./invoice-payment-operations.ts";
import { businessInput, defineOperation, OperationError, type Transaction } from "./operations.ts";
import { pragueToday } from "./supplier-operations.ts";

export function testTransactionsEnabled() {
  return process.env.CINKBOT_TEST_TRANSACTIONS === "1";
}

export function bankSources() {
  const sources: BankEntry["source"][] = [];
  if (testTransactionsEnabled()) sources.push("test");
  if (bankMailDomain()) sources.push(...mailBanks.map((bank) => bank.source));
  return sources;
}

function requireInbox() {
  if (!bankSources().length) throw new OperationError("access_denied");
}

function requireTestMode() {
  if (!testTransactionsEnabled()) throw new OperationError("access_denied");
}

type Context = Parameters<typeof listInvoiceAccountChoices.run>[0];
async function accounts(context: Context) {
  const { bankAccount, additionalBankAccounts, bankAccountLabels } =
    await listInvoiceAccountChoices.run(context, {
      organizationId: context.business.id,
    });
  return {
    accounts: [bankAccount, ...(additionalBankAccounts ?? [])].filter(Boolean),
    ...(bankAccountLabels && { bankAccountLabels }),
  };
}

const status = sql<BankEntry["status"]>`case
  when ${payment.reversedAt} is not null then 'reversed'
  when ${bank.paymentId} is not null then 'matched'
  when ${bank.reviewedAt} is not null then 'ignored'
  else 'pending' end`;

function receipts(tx: Transaction, organizationId: string, filter?: SQL) {
  const totals = paymentTotals(tx, organizationId, eq(payment.invoiceId, invoice.id));
  return tx
    .select({
      id: bank.id,
      source: bank.source,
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
      invoiceVersion: invoice.version,
      paymentVersion: totals.fields.paymentVersion,
      reviewVersion: bank.reviewVersion,
      reversalBlocked: sql<boolean>`${bank.paymentId} is not null and ${payment.reversedAt} is null and ${totals.fields.paidHalere} < ${bank.amountHalere}`,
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
    .leftJoinLateral(totals.source, sql`true`)
    .where(
      and(eq(bank.organizationId, organizationId), inArray(bank.source, bankSources()), filter)
    );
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
    requireInbox();
    if (business.role !== "owner") throw new OperationError("access_denied");
    return entry(tx, business.id, id);
  },
});

function pendingCount(tx: Transaction, organizationId: string) {
  return tx.$count(
    bank,
    and(
      eq(bank.organizationId, organizationId),
      inArray(bank.source, bankSources()),
      isNull(bank.paymentId),
      isNull(bank.reviewedAt)
    )
  );
}

export const readBankOverview = defineOperation({
  name: "read_bank_overview",
  description:
    "Owner dashboard with unresolved transfers (including opened alerts) and opted-in balances.",
  permission: "bank:manage",
  kind: "read",
  input: businessInput,
  output: z.strictObject({
    pending: z.int().nonnegative(),
    balances: listBankBalances.output,
    bankAccountLabels: bankAccountLabels.optional(),
  }),
  async run(context, input) {
    requireInbox();
    const pending = await pendingCount(context.tx, input.organizationId);
    const balances = bankMailDomain() ? await listBankBalances.run(context, input) : [];
    const labels = balances.length ? (await accounts(context)).bankAccountLabels : undefined;
    return { pending, balances, ...(labels && { bankAccountLabels: labels }) };
  },
});

export const listBankTransactions = defineOperation({
  name: "list_bank_transactions",
  description: "List enabled incoming transfers and review outcomes for the profile owner.",
  permission: "bank:manage",
  kind: "read",
  input: businessInput.extend({
    status: bankStatus.optional(),
    offset: z.int().min(0).max(2147483647).default(0),
  }),
  output: z.strictObject({
    accounts: z.array(z.string()),
    bankAccountLabels: bankAccountLabels.optional(),
    items: z.array(bankEntry),
    more: z.boolean(),
    pending: z.int().nonnegative(),
  }),
  async run(context, input) {
    requireInbox();
    const { tx } = context;
    const items = await receipts(
      tx,
      input.organizationId,
      input.status ? eq(status, input.status) : undefined
    )
      .orderBy(
        input.status === "pending"
          ? desc(sql`coalesce((
        select r.reopened_at from ${bankReopening} r where r.transaction_id = ${bank.id}
        and r.review_version = ${bank.reviewVersion} and r.organization_id = ${bank.organizationId}
      ), ${bank.createdAt})`)
          : desc(bank.createdAt),
        desc(bank.id)
      )
      .limit(bankPageSize + 1)
      .offset(input.offset);
    const pending = await pendingCount(tx, input.organizationId);
    return {
      items: items.slice(0, bankPageSize),
      more: items.length > bankPageSize,
      pending,
      ...(await accounts(context)),
    };
  },
});

const incoming = businessInput.extend(transferFields.shape);
const preview = incoming.partial({ externalId: true });
type Transfer = z.output<typeof preview>;
type Target = { invoiceId: string; version: number; paymentVersion: number };

function sameTransfer(existing: z.output<typeof transferFields>, input: Transfer) {
  return (
    accountKey(existing.account) === accountKey(input.account) &&
    existing.variableSymbol === input.variableSymbol &&
    existing.amountHalere === input.amountHalere &&
    existing.paidOn === input.paidOn
  );
}

const invoiceAccount = sql<string>`coalesce(${invoice.bankAccountOverride}, ${invoice.supplier} #>> '{fields,bankAccount}')`;

// Use a previous VS only as a manual hint. Never retain or search the sender's
// bank details. Conflicting histories cannot identify a customer.
async function previousCustomer(tx: Transaction, organizationId: string, receipt: BankEntry) {
  if (!receipt.variableSymbol) return;
  const rows = await tx
    .selectDistinct({ customerId: invoice.customerId })
    .from(bank)
    .innerJoin(
      payment,
      and(eq(bank.organizationId, payment.organizationId), eq(bank.paymentId, payment.id))
    )
    .innerJoin(
      invoice,
      and(eq(invoice.organizationId, payment.organizationId), eq(invoice.id, payment.invoiceId))
    )
    .where(
      and(
        eq(bank.organizationId, organizationId),
        eq(bank.source, receipt.source),
        inArray(bank.account, accountSpellings(receipt.account)),
        eq(bank.variableSymbol, receipt.variableSymbol),
        lte(bank.paidOn, receipt.paidOn),
        isNull(payment.reversedAt)
      )
    )
    .limit(2);
  return rows.length === 1 ? rows[0].customerId : undefined;
}

export const suggestBankInvoices = defineOperation({
  name: "suggest_bank_invoices",
  description: "Suggest open invoices for manual review of one pending receipt.",
  permission: "bank:manage",
  kind: "read",
  input: readBankTransaction.input,
  output: z.array(bankSuggestion),
  async run(context, input) {
    const { tx } = context;
    const { organizationId } = input;
    const receipt = await readBankTransaction.run(context, input);
    if (receipt.status !== "pending" || receipt.reason === "own_transfer") return [];
    const customer = await previousCustomer(tx, organizationId, receipt);
    const { source, fields } = paymentTotals(tx, organizationId);
    const open =
      sql`${invoice.grossHalere} - ${invoice.creditedHalere} - ${fields.paidHalere}`.mapWith(
        Number
      );
    const amount = sql`${open} = ${receipt.amountHalere}`;
    const symbol = receipt.variableSymbol
      ? eq(invoice.variableSymbol, receipt.variableSymbol)
      : sql`false`;
    const history = customer ? eq(invoice.customerId, customer) : sql`false`;
    const priority = sql`case when ${symbol} then 0 when ${history} then 1 else 2 end`;
    const rows = await tx
      .select({
        id: invoice.id,
        number: invoice.number,
        version: invoice.version,
        paymentVersion: fields.paymentVersion,
        customerName: sql<string>`${invoice.customer} #>> '{fields,name}'`,
        issueDate: invoice.issueDate,
        variableSymbol: invoice.variableSymbol,
        paymentMethod: invoice.paymentMethod,
        bankAccount: invoiceAccount,
        outstandingHalere: open,
        priority: priority.mapWith(Number),
      })
      .from(invoice)
      .leftJoin(source, eq(source.invoiceId, invoice.id))
      .where(
        and(
          eq(invoice.organizationId, organizationId),
          isNotNull(invoice.number),
          isNull(invoice.creditOfId),
          eq(invoice.paymentMethod, "bank"),
          inArray(invoiceAccount, accountSpellings(receipt.account)),
          lte(invoice.issueDate, receipt.paidOn),
          sql`${open} > 0`,
          or(symbol, history, amount)
        )
      )
      .orderBy(priority, desc(amount), desc(invoice.issueDate), invoice.id)
      .limit(3);
    return rows.map(({ priority, number, issueDate, ...row }) => ({
      ...row,
      number: number!,
      issueDate: issueDate!,
      hint: bankSuggestion.shape.hint.options[priority],
    }));
  },
});

async function classify(
  tx: Transaction,
  input: Transfer
): Promise<
  | { reason: NonNullable<BankEntry["reason"]>; expectedHalere?: number; invoiceNumber?: string }
  | { target: Target; invoiceNumber: string }
> {
  const { organizationId, variableSymbol, account, paidOn, amountHalere } = input;
  if (!variableSymbol) return { reason: "missing_symbol" };
  // Look at all issued originals, even settled ones. A reused symbol is ambiguous.
  const matches = await tx
    .select({
      id: invoice.id,
      number: invoice.number,
      method: invoice.paymentMethod,
      issueDate: invoice.issueDate,
      account: invoiceAccount,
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
  if (accountKey(match.account) !== accountKey(account)) return { reason: "account" };
  if (!match.issueDate || paidOn < match.issueDate) return { reason: "date" };
  const { version, settlement } = await currentPaymentState(tx, { organizationId, id: match.id });
  if (!settlement.outstandingHalere) return { reason: "settled" };
  const expectedHalere = settlement.outstandingHalere;
  const invoiceNumber = match.number!;
  if (amountHalere < expectedHalere) return { reason: "partial", expectedHalere, invoiceNumber };
  if (amountHalere > expectedHalere)
    return { reason: "overpayment", expectedHalere, invoiceNumber };
  return {
    target: { invoiceId: match.id, version, paymentVersion: settlement.paymentVersion },
    invoiceNumber,
  };
}

const previewResult = z.strictObject({
  status: z.enum([
    "match",
    "review",
    "duplicate",
    "conflict",
    "possible_duplicate",
    "unregistered",
    "future",
  ]),
  reason: discrepancy.optional(),
  expectedHalere: z.int().positive().optional(),
  invoiceNumber: z.string().optional(),
});

export const previewTestTransaction = defineOperation({
  name: "preview_test_transaction",
  description: "Preview a simulated CZK transfer without saving a receipt or recording a payment.",
  permission: "bank:manage",
  kind: "read",
  input: preview,
  output: previewResult,
  async run(context, input): Promise<z.output<typeof previewResult>> {
    requireTestMode();
    const { tx } = context;
    const { organizationId, externalId } = input;
    if (externalId) {
      const [existing] = await receipts(
        tx,
        organizationId,
        and(eq(bank.source, "test"), eq(bank.externalId, externalId))
      );
      if (existing) return { status: sameTransfer(existing, input) ? "duplicate" : "conflict" };
    }
    if (input.paidOn > pragueToday()) return { status: "future" };
    if (!(await accounts(context)).accounts.map(accountKey).includes(accountKey(input.account)))
      return { status: "unregistered" };
    const result = await classify(tx, input);
    if ("reason" in result) return { status: "review", ...result };

    const possible = await possibleDuplicate(tx, input, result.target);
    return {
      status: possible ? "possible_duplicate" : "match",
      invoiceNumber: result.invoiceNumber,
    };
  },
});

async function possibleDuplicate(tx: Transaction, input: Transfer, target: Target) {
  const { organizationId } = input;
  // A delayed notification can look like the exact remainder after a manual or imported
  // payment. Even a reversed entry needs review. Other bank receipts have their own ID.
  const [possible] = await tx
    .select({ id: payment.id })
    .from(payment)
    .leftJoin(
      bank,
      and(eq(bank.organizationId, payment.organizationId), eq(bank.paymentId, payment.id))
    )
    .where(
      and(
        eq(payment.organizationId, organizationId),
        eq(payment.invoiceId, target.invoiceId),
        eq(payment.method, "bank"),
        eq(payment.refund, false),
        eq(payment.paidOn, input.paidOn),
        eq(payment.amountHalere, input.amountHalere),
        input.externalId ? isNull(bank.id) : undefined
      )
    )
    .limit(1);

  return !!possible;
}

type PaymentContext = Parameters<typeof recordPayment>[0];

async function post(
  context: PaymentContext,
  transfer: z.output<typeof incoming>,
  target: Target,
  reviewed: boolean
) {
  const saved = await recordPayment(
    context,
    {
      organizationId: transfer.organizationId,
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

// Internal only. The caller must hold the profile write lock and verify account
// ownership. The mail receiver never accepts normalized fields from a client.
export async function storeTransfer(
  context: PaymentContext,
  input: z.output<typeof incoming>,
  source: BankEntry["source"],
  autoMatch: boolean,
  ownTransfer = false
) {
  const { tx, actor } = context;
  const { organizationId, externalId } = input;
  // Test IDs are opaque. Air Bank IDs used to include the literal account as
  // printed on the notice. A replay must never create a second receipt.
  const ids = new Set([externalId]);
  if (source === "airbank") {
    const suffix = externalId.slice(externalId.indexOf(":"));
    for (const account of accountSpellings(input.account)) ids.add(account + suffix);
  }
  const [existing, ambiguous] = await receipts(
    tx,
    organizationId,
    and(eq(bank.source, source), inArray(bank.externalId, [...ids]))
  ).limit(2);
  if (ambiguous) return null;
  if (existing) return sameTransfer(existing, input) ? { record: existing, created: false } : null;
  const result: Awaited<ReturnType<typeof classify>> = ownTransfer
    ? { reason: "own_transfer" }
    : await classify(tx, input);
  let reason: BankEntry["reason"] = null;
  let paymentId: string | undefined;
  if ("reason" in result) reason = result.reason;
  else if (source !== "test" && (await possibleDuplicate(tx, input, result.target)))
    reason = "possible_duplicate";
  else if (!autoMatch) reason = "manual";
  else paymentId = await post(context, input, result.target, false);
  const [saved] = await tx
    .insert(bank)
    .values({
      ...input,
      source,
      userId: actor.userId,
      reason,
      paymentId,
      expectedHalere: "reason" in result ? result.expectedHalere : undefined,
    })
    .returning({ id: bank.id });
  return { record: await entry(tx, organizationId, saved.id), created: true };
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
    if (
      input.paidOn > pragueToday() ||
      !(await accounts(context)).accounts.map(accountKey).includes(accountKey(input.account))
    )
      throw new OperationError("invalid_input");
    const receipt = await storeTransfer(context, input, "test", true);
    if (!receipt) throw new OperationError("conflict");
    return receipt.record;
  },
});

// One version per review cycle. Retrying a decision is safe, but an older
// dialog must never apply a decision after a receipt has been reopened.
const reviewKey = businessInput.extend({
  id: z.uuid(),
  reviewVersion: z.int().nonnegative().default(0),
});
export const reviewBankTransaction = defineOperation({
  name: "review_bank_transaction",
  description: "Assign a receipt, ignore it, or reopen a decision and reverse its active payment.",
  permission: "bank:manage",
  kind: "write",
  input: z.discriminatedUnion("action", [
    reviewKey.extend({ action: z.literal("ignore") }),
    reviewKey.extend({
      action: z.literal("reopen"),
      status: bankStatus.exclude(["pending"]),
      paymentId: bankEntry.shape.paymentId,
      invoiceVersion: bankEntry.shape.invoiceVersion,
      paymentVersion: bankEntry.shape.paymentVersion,
    }),
    reviewKey.extend({
      action: z.literal("match"),
      invoiceId: z.uuid(),
      version: z.int().positive(),
      paymentVersion: z.int().nonnegative(),
    }),
  ]),
  output: bankEntry,
  async run(context, input) {
    requireInbox();
    const { tx, actor } = context;
    const { organizationId, id } = input;
    const current = await entry(tx, organizationId, id);
    const target = and(eq(bank.organizationId, organizationId), eq(bank.id, id));
    if (input.action === "reopen") {
      if (current.status === "pending" && current.reviewVersion === input.reviewVersion + 1)
        return current;
      if (
        current.status !== input.status ||
        current.reviewVersion !== input.reviewVersion ||
        current.paymentId !== input.paymentId ||
        current.invoiceVersion !== input.invoiceVersion ||
        current.paymentVersion !== input.paymentVersion
      )
        throw new OperationError("conflict");

      // All of this runs in the same profile-locked transaction as the review.
      if (current.status === "matched") {
        await reverseInvoicePayment.run(context, {
          organizationId,
          id: current.invoiceId!,
          paymentId: current.paymentId!,
          version: current.invoiceVersion!,
          paymentVersion: current.paymentVersion!,
          requestId: randomUUID(),
        });
      }
      const reviewVersion = current.reviewVersion + 1;
      const [previous] = await tx
        .select({ reviewedAt: bank.reviewedAt, reviewedBy: bank.reviewedBy })
        .from(bank)
        .where(target);
      await tx.insert(bankReopening).values({
        ...previous,
        organizationId,
        transactionId: id,
        reviewVersion,
        paymentId: current.paymentId,
        reopenedBy: actor.userId,
      });
      await tx
        .update(bank)
        .set({
          reviewVersion,
          paymentId: null,
          reviewedAt: null,
          reviewedBy: null,
          reason: current.reason ?? "reopened",
        })
        .where(target);
      return entry(tx, organizationId, id);
    }
    if (current.reviewVersion !== input.reviewVersion) throw new OperationError("conflict");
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
    const paymentId =
      input.action === "match"
        ? await post(context, { ...current, organizationId }, input, true)
        : null;
    await tx
      .update(bank)
      .set({ paymentId, reviewedAt: new Date(), reviewedBy: actor.userId })
      .where(target);
    return entry(tx, organizationId, id);
  },
});
