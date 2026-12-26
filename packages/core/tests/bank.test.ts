import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoice, member } from "@cinkbot/db";
import {
  importTestTransaction,
  listBankTransactions,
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

const primary = "1234567/0100";
const account = "7654321/0100";
const conflict = { code: "conflict" };
const invalid = { code: "invalid_input" };
const denied = { code: "access_denied" };

beforeEach(() => {
  vi.stubEnv("CINKBOT_TEST_TRANSACTIONS", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function example() {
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
        priceHalere: 10_001,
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
    amountHalere: 10_001,
    paidOn: form.issueDate,
  };
  const receive = (changes: Partial<typeof transfer> = {}) =>
    execute(db, actor, importTestTransaction, {
      ...transfer,
      externalId: randomUUID(),
      ...changes,
    });
  const match = (id: string) => ({
    organizationId,
    id,
    action: "match",
    invoiceId: issued.id,
    version: issued.version,
    paymentVersion: 0,
  });
  const payments = () => execute(db, actor, listInvoicePayments, key);
  return { ...profile, configure, form, issue, issued, key, transfer, receive, match, payments };
}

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
