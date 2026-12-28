import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bankReopening, bankTransaction, invoice, member, operationEvent } from "@cinkbot/db";
import {
  readBankOverview,
  suggestBankInvoices,
  importTestTransaction,
  listBankTransactions,
  previewTestTransaction,
  reviewBankTransaction,
} from "../src/bank-operations.ts";
import { createCustomer } from "../src/directory-operations.ts";
import {
  correctInvoice,
  issueCreditNote,
  issueInvoice,
  prepareInvoice,
} from "../src/invoice-operations.ts";
import {
  listInvoicePayments,
  recordInvoicePayment,
  reverseInvoicePayment,
} from "../src/invoice-payment-operations.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { applyInvoiceRenumbering, previewInvoiceRenumbering } from "../src/renumber-operations.ts";
import { updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const primary = "1234570/0100";
const account = "7654322/0100";
const conflict = { code: "conflict" };
const invalid = { code: "invalid_input" };
const denied = { code: "access_denied" };

beforeEach(() => {
  vi.stubEnv("CINKBOT_TEST_TRANSACTIONS", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function example(priceHalere = 10_001) {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const configure = (organizationId: string) =>
    execute(db, actor, updateSupplierSettings, {
      ...defaultSupplierSettings(organizationId, "Školení"),
      ico: "01234567",
      street: "U Lesa 8",
      city: "Písek",
      postalCode: "397 01",
      bankAccount: primary,
      additionalBankAccounts: [account],
    });
  await configure(organizationId);
  const customer = await execute(db, actor, createCustomer, { organizationId, name: "Pekárna" });
  const form = {
    ...(await execute(db, actor, prepareInvoice, { organizationId })),
    customer: copyCustomer(organizationId, customer),
    bankAccountOverride: account,
    issueDate: "2002-03-01",
    dueDate: "2002-03-15",
    items: [
      {
        id: randomUUID(),
        sourceId: null,
        sourceVersion: null,
        quantity: "1",
        vatRate: 0,
        name: "Přednáška",
        description: "",
        unit: "ks",
        priceHalere,
      },
    ],
  };
  const issue = (paymentMethod: "cash" | "bank" = "bank") =>
    execute(db, actor, issueInvoice, {
      organizationId,
      id: randomUUID(),
      requestId: randomUUID(),
      version: 0,
      invoice: { ...form, paymentMethod },
    });
  const issued = await issue();
  const key = { organizationId, id: issued.id };
  const transfer = {
    organizationId,
    externalId: String(randomUUID()),
    account,
    variableSymbol: issued.variableSymbol!,
    amountHalere: priceHalere,
    paidOn: form.issueDate,
  };
  const receive = (changes: Partial<typeof transfer> = {}) =>
    execute(db, actor, importTestTransaction, {
      ...transfer,
      externalId: randomUUID(),
      ...changes,
    });
  const preview = (changes: Partial<typeof transfer> = {}) =>
    execute(db, actor, previewTestTransaction, { ...transfer, ...changes });
  const match = (id: string) => ({
    organizationId,
    id,
    action: "match",
    invoiceId: issued.id,
    version: issued.version,
    paymentVersion: 0,
  });
  const payments = () => execute(db, actor, listInvoicePayments, key);
  return {
    ...profile,
    configure,
    form,
    issue,
    issued,
    key,
    transfer,
    receive,
    preview,
    match,
    payments,
  };
}

it("previews matches and discrepancies without storing receipts, payments or audit events", async () => {
  const { organizationId, preview, issued, payments } = await example();
  const events = () => db.$count(operationEvent, eq(operationEvent.organizationId, organizationId));
  const before = await events();
  const invoiceNumber = issued.number;
  expect(await preview()).toEqual({ status: "match", invoiceNumber });
  expect(await preview({ externalId: undefined })).toEqual({ status: "match", invoiceNumber });
  expect(await preview({ amountHalere: 10_000 })).toEqual({
    status: "review",
    reason: "partial",
    expectedHalere: 10_001,
    invoiceNumber,
  });
  expect(await preview({ amountHalere: 10_002 })).toEqual({
    status: "review",
    reason: "overpayment",
    expectedHalere: 10_001,
    invoiceNumber,
  });
  expect(await preview({ variableSymbol: "" })).toEqual({
    status: "review",
    reason: "missing_symbol",
  });
  expect(await preview({ account: primary })).toEqual({ status: "review", reason: "account" });
  expect(await preview({ account: "000-007654322/0100" })).toEqual({
    status: "match",
    invoiceNumber,
  });
  expect(await preview({ account: "4444444/0100" })).toEqual({ status: "unregistered" });
  expect(await preview({ paidOn: "9999-12-31" })).toEqual({ status: "future" });
  await expect(preview({ amountHalere: -1 })).rejects.toMatchObject(invalid);
  expect(await db.$count(bankTransaction, eq(bankTransaction.organizationId, organizationId))).toBe(
    0
  );
  expect((await payments()).items).toEqual([]);
  expect(await events()).toBe(before);
});

it("checks existing IDs only inside the selected profile before matching", async () => {
  const { other, configure, preview, receive, transfer, issued } = await example();
  await configure(other);
  expect(await preview({ organizationId: other })).toEqual({
    status: "review",
    reason: "unknown_symbol",
  });
  await receive({ ...transfer, organizationId: other });
  expect(await preview()).toEqual({ status: "match", invoiceNumber: issued.number });
  await receive(transfer);
  expect(await preview()).toEqual({ status: "duplicate" });
  for (const change of [
    { account: primary },
    { paidOn: "2002-03-02" },
    { variableSymbol: "" },
    { amountHalere: 10_000 },
  ])
    expect(await preview(change)).toEqual({ status: "conflict" });
});

it("flags a delayed bank notification matching a manual receipt even after reversal", async () => {
  const { actor, key, issued, transfer, preview, issue, payments } = await example(10_000);
  const additional = await issue();
  const record = (amountHalere: number, paymentVersion: number) =>
    execute(db, actor, recordInvoicePayment, {
      ...key,
      version: issued.version,
      paymentVersion,
      requestId: randomUUID(),
      paidOn: transfer.paidOn,
      method: "bank",
      amountHalere,
    });
  const full = await record(10_000, 0);
  await execute(db, actor, reverseInvoicePayment, {
    ...key,
    version: issued.version,
    paymentVersion: 1,
    requestId: randomUUID(),
    paymentId: full.id,
  });
  expect(await preview()).toEqual({ status: "possible_duplicate", invoiceNumber: issued.number });
  expect(await preview({ variableSymbol: additional.variableSymbol! })).toEqual({
    status: "match",
    invoiceNumber: additional.number,
  });
  await record(5_000, 2);
  expect(await preview({ amountHalere: 5_000 })).toEqual({
    status: "possible_duplicate",
    invoiceNumber: issued.number,
  });
  expect(await preview({ amountHalere: 5_000, paidOn: "2002-03-02" })).toEqual({
    status: "match",
    invoiceNumber: issued.number,
  });
  expect((await payments()).settlement.outstandingHalere).toBe(5_000);
});

it("distinguishes separate bank receipts of the same amount on the same day", async () => {
  const { actor, receive, match, preview, issued } = await example(10_000);
  const partial = await receive({ amountHalere: 5_000 });
  await execute(db, actor, reviewBankTransaction, match(partial.id));
  expect(await preview({ amountHalere: 5_000, externalId: undefined })).toEqual({
    status: "possible_duplicate",
    invoiceNumber: issued.number,
  });
  expect(await preview({ amountHalere: 5_000 })).toEqual({
    status: "match",
    invoiceNumber: issued.number,
  });
});

it("posts an exact transfer once and keeps its reversal on replay", async () => {
  const { actor, organizationId, key, issued, transfer, receive, payments } = await example();
  const [first, retry] = await Promise.all([receive(transfer), receive(transfer)]);
  expect(retry).toEqual(first);
  expect(first).toMatchObject({
    status: "matched",
    invoiceId: key.id,
    paymentId: expect.any(String),
  });
  await expect(receive({ ...transfer, amountHalere: 10_000 })).rejects.toMatchObject(conflict);
  expect(await payments()).toMatchObject({
    items: [{ id: first.paymentId, method: "bank", amountHalere: 10_001, paidOn: transfer.paidOn }],
    settlement: { status: "paid", paymentVersion: 1 },
  });
  expect(await receive()).toMatchObject({ status: "pending", reason: "settled" });
  await execute(db, actor, reverseInvoicePayment, {
    ...key,
    version: issued.version,
    paymentVersion: 1,
    paymentId: first.paymentId,
    requestId: randomUUID(),
  });
  const replay = await receive(transfer);
  expect(replay).toMatchObject({ id: first.id, status: "reversed" });
  const { items } = await execute(db, actor, listBankTransactions, { organizationId });
  expect(items).toHaveLength(2);
  expect(items).toContainEqual(replay);
  expect((await payments()).settlement).toMatchObject({ paymentVersion: 2, paidHalere: 0 });
});

it("keeps payments for old PDF symbols pending after a symbol swap or later reassignment", async () => {
  const { actor, organizationId, issue, issued, receive, payments } = await example();
  const second = await issue();
  const changes = [
    { id: issued.id, variableSymbol: second.variableSymbol },
    { id: second.id, variableSymbol: issued.variableSymbol },
  ];
  const preview = await execute(db, actor, previewInvoiceRenumbering, { organizationId, changes });
  await execute(db, actor, applyInvoiceRenumbering, {
    organizationId,
    changes,
    approval: preview.approval,
  });
  // The payer can have the earlier revision. Both invoices have the same amount and account.
  expect(await receive()).toMatchObject({
    status: "pending",
    reason: "ambiguous",
    paymentId: null,
  });
  expect(await receive({ variableSymbol: second.variableSymbol! })).toMatchObject({
    status: "pending",
    reason: "ambiguous",
    paymentId: null,
  });
  expect(preview.items.map((row) => row.duplicateSymbol)).toEqual([true, true]);
  expect((await payments()).items).toHaveLength(0);
  const release = {
    organizationId,
    changes: [{ id: second.id, variableSymbol: "0000123" }],
  };
  const reviewed = await execute(db, actor, previewInvoiceRenumbering, release);
  await execute(db, actor, applyInvoiceRenumbering, { ...release, approval: reviewed.approval });
  const later = await issue();
  const reassign = {
    organizationId,
    changes: [{ id: later.id, variableSymbol: issued.variableSymbol }],
  };
  const reused = await execute(db, actor, previewInvoiceRenumbering, reassign);
  expect(reused.items[0].duplicateSymbol).toBe(true);

  // The same invoice keeping its own symbol across revisions is unambiguous.
  const rename = { organizationId, changes: [{ id: second.id, number: "FB2025001" }] };
  const renamed = await execute(db, actor, previewInvoiceRenumbering, rename);
  expect(renamed.items[0].duplicateSymbol).toBe(false);
  await execute(db, actor, applyInvoiceRenumbering, { ...rename, approval: renamed.approval });
  expect(await receive({ variableSymbol: "0000123" })).toMatchObject({
    status: "matched",
    invoiceId: second.id,
  });
});

it("keeps uncertain transfers pending and permits explicit dismissal or assignment", async () => {
  const { actor, organizationId, issue, key, transfer, receive, match, payments } = await example();
  const cash = await issue("cash");
  const missing = await receive({ variableSymbol: "" });
  expect(missing).toMatchObject({ status: "pending", reason: "missing_symbol" });
  for (const [changes, reason] of [
    [{ variableSymbol: "9876543210" }, "unknown_symbol"],
    [{ account: primary }, "account"],
    [{ variableSymbol: cash.variableSymbol! }, "cash"],
    [{ paidOn: "2002-02-28" }, "date"],
  ] as const) {
    expect(await receive(changes)).toMatchObject({ status: "pending", reason, paymentId: null });
  }
  // Normal numbering never reuses a symbol. Simulate a collision in historical data.
  const second = await issue();
  await db
    .update(invoice)
    .set({ variableSymbol: transfer.variableSymbol })
    .where(and(eq(invoice.organizationId, organizationId), eq(invoice.id, second.id)));
  const ambiguous = await receive(transfer);
  expect(ambiguous).toMatchObject({ status: "pending", reason: "ambiguous" });
  expect((await payments()).items).toEqual([]);
  const ignore = { organizationId, id: ambiguous.id, action: "ignore" };
  await execute(db, actor, reviewBankTransaction, ignore);
  expect(await receive(transfer)).toMatchObject({ id: ambiguous.id, status: "ignored" });
  await expect(
    execute(db, actor, reviewBankTransaction, match(ambiguous.id))
  ).rejects.toMatchObject(conflict);
  const assigned = await execute(db, actor, reviewBankTransaction, match(missing.id));
  expect(assigned).toMatchObject({ status: "matched", invoiceId: key.id });
  expect((await payments()).settlement.status).toBe("paid");
});

it("checks both versions on review and auto-matches only the remaining balance", async () => {
  const { actor, form, key, issued, receive, match, payments } = await example();
  const partial = await receive({ amountHalere: 4_000 });
  expect(partial).toMatchObject({ status: "pending", reason: "partial" });
  const corrected = await execute(db, actor, correctInvoice, {
    ...key,
    version: issued.version,
    requestId: randomUUID(),
    invoice: { ...form, note: "Oprava" },
  });
  const stale = match(partial.id);
  await expect(execute(db, actor, reviewBankTransaction, stale)).rejects.toMatchObject(conflict);
  const fresh = { ...stale, version: corrected.version };
  await execute(db, actor, reviewBankTransaction, fresh);
  expect((await payments()).settlement).toMatchObject({
    paidHalere: 4_000,
    outstandingHalere: 6_001,
  });
  const extra = await receive();
  expect(extra).toMatchObject({ status: "pending", reason: "overpayment" });
  await expect(
    execute(db, actor, reviewBankTransaction, { ...fresh, id: extra.id })
  ).rejects.toMatchObject(conflict);
  expect(await receive({ amountHalere: 6_001 })).toMatchObject({ status: "matched" });
  expect((await payments()).settlement).toMatchObject({ paymentVersion: 2, status: "paid" });
});

it("compares against the open amount after a credit and retains the original discrepancy", async () => {
  const { actor, issued, key, transfer, receive, payments } = await example();
  await execute(db, actor, issueCreditNote, {
    ...key,
    version: issued.version,
    paymentVersion: 0,
    requestId: randomUUID(),
    issueDate: transfer.paidOn,
    taxDate: "",
    reason: "Sleva",
    lines: [{ id: issued.items[0].id, netHalere: 1 }],
  });
  const pending = await receive(transfer);
  expect(pending).toMatchObject({
    status: "pending",
    reason: "overpayment",
    expectedHalere: 10_000,
  });
  expect(await receive({ amountHalere: 10_000 })).toMatchObject({ status: "matched" });
  expect(await receive(transfer)).toEqual(pending);
  expect((await payments()).settlement).toMatchObject({
    status: "paid",
    paidHalere: 10_000,
    creditedHalere: 1,
  });
});

it("books the full excess only after explicit review", async () => {
  const { actor, key, issued, receive, match, payments, transfer } = await example();
  const amountHalere = 10_002;
  const excess = await receive({ amountHalere });
  expect(excess).toMatchObject({ status: "pending", reason: "overpayment" });
  await expect(
    execute(db, actor, recordInvoicePayment, {
      ...key,
      version: issued.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      paidOn: transfer.paidOn,
      method: "bank",
      amountHalere,
    })
  ).rejects.toMatchObject(invalid);
  expect((await payments()).items).toEqual([]);
  await execute(db, actor, reviewBankTransaction, match(excess.id));
  expect((await payments()).settlement).toMatchObject({
    status: "overpaid",
    paidHalere: amountHalere,
    overpaidHalere: 1,
  });
});

it("isolates symbols, external IDs and reviews across profiles owned by the same user", async () => {
  const { actor, configure, other, transfer, receive, payments } = await example();
  await configure(other);
  const foreign = await receive({ ...transfer, organizationId: other });
  expect(foreign).toMatchObject({ status: "pending", reason: "unknown_symbol" });
  const { organizationId } = transfer;
  expect((await execute(db, actor, listBankTransactions, { organizationId })).items).toEqual([]);
  await expect(
    execute(db, actor, reviewBankTransaction, { organizationId, id: foreign.id, action: "ignore" })
  ).rejects.toMatchObject({ code: "not_found" });
  expect((await payments()).items).toEqual([]);
  expect(await receive(transfer)).toMatchObject({ status: "matched" });
});

it("validates incoming transfers and restricts processing to the owner's UI", async () => {
  const profile = await example();
  const { actor, memberId, organizationId, transfer, receive, match, payments } = profile;
  for (const change of [
    { account: "4444444/0100" },
    { variableSymbol: "VS123" },
    { amountHalere: 0 },
    { amountHalere: -1 },
    { amountHalere: 1.5 },
    { paidOn: "9999-12-31" },
    { externalId: " " },
  ]) {
    await expect(receive(change)).rejects.toMatchObject(invalid);
  }
  const pending = await receive({ variableSymbol: "" });
  vi.stubEnv("CINKBOT_TEST_TRANSACTIONS", undefined);
  await expect(receive(transfer)).rejects.toMatchObject(denied);
  await expect(execute(db, actor, previewTestTransaction, transfer)).rejects.toMatchObject(denied);
  await expect(execute(db, actor, listBankTransactions, { organizationId })).rejects.toMatchObject(
    denied
  );
  await expect(execute(db, actor, reviewBankTransaction, match(pending.id))).rejects.toMatchObject(
    denied
  );
  vi.stubEnv("CINKBOT_TEST_TRANSACTIONS", "1");
  const delegate = await delegateGrant(profile, [
    "invoice:payments:read",
    "invoice:payments:write",
  ]);
  const web = { ...actor, surface: "webmcp" as const };
  for (const current of [web, delegate, actor]) {
    if (current === actor)
      await db.update(member).set({ role: "clerk" }).where(eq(member.id, memberId));
    await expect(execute(db, current, readBankOverview, { organizationId })).rejects.toMatchObject(
      denied
    );
    await expect(
      execute(db, current, suggestBankInvoices, { organizationId, id: pending.id })
    ).rejects.toMatchObject(denied);
    await expect(execute(db, current, previewTestTransaction, transfer)).rejects.toMatchObject(
      denied
    );
    await expect(execute(db, current, importTestTransaction, transfer)).rejects.toMatchObject(
      denied
    );
    await expect(
      execute(db, current, listBankTransactions, { organizationId })
    ).rejects.toMatchObject(denied);
    await expect(
      execute(db, current, reviewBankTransaction, match(pending.id))
    ).rejects.toMatchObject(denied);
  }
  expect((await payments()).items).toEqual([]);
});

it("reopens ignored or assigned transfers, preserves prior links and rejects stale reviews", async () => {
  const { actor, organizationId, receive, match, payments, issue } = await example();
  const original = await receive({ variableSymbol: "" });
  const key = { organizationId, id: original.id };
  const review = (input: object) => execute(db, actor, reviewBankTransaction, { ...key, ...input });
  const reopen = (receipt: typeof original) => ({
    action: "reopen",
    status: receipt.status,
    invoiceVersion: receipt.invoiceVersion,
    paymentId: receipt.paymentId,
    paymentVersion: receipt.paymentVersion,
    reviewVersion: receipt.reviewVersion,
  });
  const ignored = await review({ action: "ignore" });
  const restored = await review(reopen(ignored));
  expect(restored).toMatchObject({ status: "pending", reviewVersion: 1 });
  await expect(review({ action: "ignore" })).rejects.toMatchObject(conflict);
  await expect(review(match(original.id))).rejects.toMatchObject(conflict);
  const assigned = await review({ ...match(original.id), reviewVersion: 1 });
  await expect(review(reopen(ignored))).rejects.toMatchObject(conflict);
  await expect(review({ ...reopen(assigned), paymentVersion: 2 })).rejects.toMatchObject(conflict);
  await expect(review({ ...reopen(assigned), paymentId: randomUUID() })).rejects.toMatchObject(
    conflict
  );
  expect((await payments()).settlement.status).toBe("paid");

  const [a, b] = await Promise.all([review(reopen(assigned)), review(reopen(assigned))]);
  expect(a).toEqual(b);
  expect(a).toMatchObject({ status: "pending", reviewVersion: 2, paymentId: null });
  expect(await payments()).toMatchObject({
    items: [{ id: assigned.paymentId, reversedAt: expect.any(String) }],
    settlement: { status: "unpaid", paymentVersion: 2 },
  });
  const other = await issue();
  const rematched = await review({
    ...match(original.id),
    reviewVersion: 2,
    invoiceId: other.id,
    version: other.version,
  });
  await expect(review(reopen(assigned))).rejects.toMatchObject(conflict);
  expect(await receive({ externalId: original.externalId, variableSymbol: "" })).toEqual(rematched);
  const archive = await db
    .select()
    .from(bankReopening)
    .where(eq(bankReopening.transactionId, original.id))
    .orderBy(bankReopening.reviewVersion);
  expect(archive).toMatchObject([
    { paymentId: null, reviewedBy: actor.userId },
    { paymentId: assigned.paymentId, reopenedBy: actor.userId },
  ]);
  expect(
    (await execute(db, actor, listInvoicePayments, { organizationId, id: other.id })).settlement
      .status
  ).toBe("paid");
});

it("rolls back reopening when a refund still relies on the payment", async () => {
  const { actor, organizationId, receive, match, issued, payments, key } = await example();
  const surplus = await receive({ amountHalere: 12_000 });
  const assigned = await execute(db, actor, reviewBankTransaction, match(surplus.id));
  await execute(db, actor, recordInvoicePayment, {
    ...key,
    version: issued.version,
    paymentVersion: 1,
    method: "bank",
    refund: true,
    amountHalere: 1_999,
    paidOn: surplus.paidOn,
    requestId: randomUUID(),
  });
  await expect(
    execute(db, actor, reviewBankTransaction, {
      organizationId,
      id: assigned.id,
      action: "reopen",
      status: "matched",
      paymentVersion: 2,
      invoiceVersion: assigned.invoiceVersion,
      paymentId: assigned.paymentId,
    })
  ).rejects.toMatchObject(conflict);
  expect(await db.$count(bankReopening, eq(bankReopening.transactionId, surplus.id))).toBe(0);
  expect((await execute(db, actor, listBankTransactions, { organizationId })).items).toMatchObject([
    { status: "matched", reversalBlocked: true },
  ]);
  expect((await payments()).settlement.status).toBe("paid");
  expect(await execute(db, actor, readBankOverview, { organizationId })).toEqual({
    pending: 0,
    balances: [],
  });
});

it("suggests open invoices by symbol, previous customer or outstanding amount only within this account", async () => {
  const { actor, organizationId, other, receive, issue, issued, transfer, payments, key } =
    await example();
  const suggest = (id: string) => execute(db, actor, suggestBankInvoices, { organizationId, id });
  const unknown = await receive({ variableSymbol: "", account: "000000-07654322/0100" });
  expect(await suggest(unknown.id)).toMatchObject([
    { id: issued.id, hint: "amount", outstandingHalere: 10_001 },
  ]);
  await expect(
    execute(db, actor, suggestBankInvoices, { organizationId: other, id: unknown.id })
  ).rejects.toMatchObject({ code: "not_found" });
  expect(await suggest((await receive({ account: primary })).id)).toEqual([]);
  expect(await suggest((await receive({ paidOn: "2002-02-28" })).id)).toEqual([]);
  const partial = await receive({ amountHalere: 10 });
  expect(await suggest(partial.id)).toMatchObject([{ id: issued.id, hint: "symbol" }]);
  const paid = await receive(transfer);
  expect(await suggest(paid.id)).toEqual([]);
  expect(await suggest(unknown.id)).toEqual([]);
  const next = await issue();
  await issue("cash");
  expect(await suggest(partial.id)).toMatchObject([
    { id: next.id, hint: "history", customerName: "Pekárna" },
  ]);
  expect((await payments()).items).toHaveLength(1);
  await execute(db, actor, reverseInvoicePayment, {
    ...key,
    version: issued.version,
    paymentVersion: 1,
    paymentId: paid.paymentId,
    requestId: randomUUID(),
  });
  expect(await suggest(partial.id)).toMatchObject([{ id: issued.id, hint: "symbol" }]);
});

it("returns a reopened older transfer on the first pending page even when newer receipts fill a page", async () => {
  const { actor, organizationId, transfer, receive } = await example();
  const first = await receive({ variableSymbol: "" });
  const key = { organizationId, id: first.id };
  await execute(db, actor, reviewBankTransaction, { ...key, action: "ignore" });
  await db.insert(bankTransaction).values(
    Array.from({ length: 25 }, () => ({
      ...transfer,
      variableSymbol: "",
      externalId: randomUUID(),
      source: "test" as const,
      reason: "missing_symbol" as const,
      userId: actor.userId,
    }))
  );
  await execute(db, actor, reviewBankTransaction, {
    ...key,
    action: "reopen",
    status: "ignored",
    paymentId: null,
    paymentVersion: null,
    invoiceVersion: null,
  });
  const pending = await execute(db, actor, listBankTransactions, {
    organizationId,
    status: "pending",
  });
  expect(pending).toMatchObject({ pending: 26, more: true });
  expect(pending.items[0]).toMatchObject({ id: first.id, reviewVersion: 1 });
  const history = await execute(db, actor, listBankTransactions, { organizationId, offset: 25 });
  expect(history.items).toMatchObject([{ id: first.id }]);
});

it("does not infer a customer from conflicting VS histories", async () => {
  const { actor, organizationId, receive, issue, form, match } = await example();
  const first = await receive();
  expect(first.status).toBe("matched");
  const second = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Jiný odběratel",
  });
  const secondInvoice = await execute(db, actor, issueInvoice, {
    organizationId,
    id: randomUUID(),
    requestId: randomUUID(),
    version: 0,
    invoice: { ...form, customer: copyCustomer(organizationId, second) },
  });
  const repeated = await receive();
  await execute(db, actor, reviewBankTransaction, {
    ...match(repeated.id),
    invoiceId: secondInvoice.id,
    version: secondInvoice.version,
  });
  await issue();
  const pending = await receive({ amountHalere: 100 });
  expect(await execute(db, actor, suggestBankInvoices, { organizationId, id: pending.id })).toEqual(
    []
  );
});
