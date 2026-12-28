import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { member } from "@cinkbot/db";
import { createCustomer } from "../src/directory-operations.ts";
import {
  correctInvoice,
  importInvoice,
  issueInvoice,
  listInvoices,
  prepareInvoice,
  readInvoice,
  readInvoicePage,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import {
  listInvoicePayments,
  recordInvoicePayment,
  reverseInvoicePayment,
} from "../src/invoice-payment-operations.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { pragueToday, updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const conflict = { code: "conflict" };
const invalid = { code: "invalid_input" };
const denied = { code: "access_denied" };
const missing = { code: "not_found" };
const unpaid = {
  paymentVersion: 0,
  paidHalere: 0,
  outstandingHalere: 10_001,
  overpaidHalere: 0,
  status: "unpaid",
};

async function example() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  async function prepare(organizationId: string) {
    await execute(db, actor, updateSupplierSettings, {
      ...defaultSupplierSettings(organizationId, "Školení"),
      ico: "01234567",
      street: "U Lesa 8",
      city: "Písek",
      postalCode: "397 01",
    });
    const customer = await execute(db, actor, createCustomer, { organizationId, name: "Pekárna" });
    return {
      ...(await execute(db, actor, prepareInvoice, { organizationId })),
      customer: copyCustomer(organizationId, customer),
      paymentMethod: "cash" as const,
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
  }
  const invoice = await prepare(organizationId);
  const key = { organizationId, id: randomUUID() };
  const issue = { ...key, invoice, version: 0, requestId: randomUUID() };
  const issued = await execute(db, actor, issueInvoice, issue);
  const command = {
    ...key,
    version: issued.version,
    paymentVersion: 0,
    requestId: randomUUID(),
    amountHalere: 4_000,
    paidOn: "2002-02-28",
    method: "bank",
    note: "Záloha před vystavením",
  };
  function reverse(paymentId: string, paymentVersion: number) {
    return { ...key, version: issued.version, paymentVersion, paymentId, requestId: randomUUID() };
  }
  function correct(priceHalere: number, paymentVersion: number, version = issued.version) {
    return execute(db, actor, correctInvoice, {
      ...key,
      version,
      paymentVersion,
      requestId: randomUUID(),
      invoice: { ...invoice, items: [{ ...invoice.items[0], priceHalere }] },
    });
  }
  return { ...profile, key, issued, issue, prepare, command, reverse, correct };
}

it("settles to the last haléř and retains reversed payments without revising the invoice", async () => {
  const { actor, key, issued, command, reverse } = await example();
  const list = () => execute(db, actor, listInvoicePayments, key);
  expect(await list()).toEqual({ version: issued.version, items: [], settlement: unpaid });
  const first = await execute(db, actor, recordInvoicePayment, command);
  expect(first).toMatchObject({
    actor: "Test",
    invoiceId: key.id,
    version: issued.version,
    amountHalere: 4_000,
    paidOn: command.paidOn,
    method: "bank",
    note: command.note,
    reversedAt: null,
  });
  expect(first).not.toHaveProperty("requestId");
  expect(first).not.toHaveProperty("requestHash");
  const partial = {
    ...unpaid,
    paymentVersion: 1,
    paidHalere: 4_000,
    outstandingHalere: 6_001,
    status: "partial",
  };
  expect(await list()).toEqual({ version: issued.version, items: [first], settlement: partial });
  expect((await execute(db, actor, readInvoice, key)).settlement).toEqual(partial);

  const final = {
    ...key,
    version: issued.version,
    paymentVersion: 1,
    requestId: randomUUID(),
    amountHalere: 6_001,
    paidOn: pragueToday(),
    method: "cash",
  };
  await expect(
    execute(db, actor, recordInvoicePayment, { ...final, amountHalere: 6_002 })
  ).rejects.toMatchObject(invalid);
  const second = await execute(db, actor, recordInvoicePayment, final);
  expect(second).toMatchObject({
    amountHalere: 6_001,
    method: "cash",
    paidOn: final.paidOn,
    note: "",
    reversedAt: null,
  });
  const paid = {
    ...unpaid,
    paymentVersion: 2,
    paidHalere: 10_001,
    outstandingHalere: 0,
    status: "paid",
  };
  expect((await list()).settlement).toEqual(paid);
  const detail = await execute(db, actor, readInvoice, key);
  expect(detail.invoice).toEqual(issued);
  expect(detail.events).toHaveLength(1);
  expect(detail.settlement).toEqual(paid);
  await expect(
    execute(db, actor, recordInvoicePayment, {
      ...command,
      requestId: randomUUID(),
      paymentVersion: 2,
      amountHalere: 1,
    })
  ).rejects.toMatchObject(invalid);

  const reversed = await execute(db, actor, reverseInvoicePayment, reverse(second.id, 2));
  expect(reversed).toEqual({ id: second.id, invoiceId: key.id, reversedAt: expect.any(String) });
  const history = await list();
  expect(history.items).toHaveLength(2);
  expect(history.items).toContainEqual(first);
  expect(history.items.find((payment) => payment.id === second.id)).toMatchObject({
    amountHalere: second.amountHalere,
    reversedAt: reversed.reversedAt,
    reversedBy: "Test",
  });
  expect(history.settlement).toEqual({ ...partial, paymentVersion: 3 });
  expect(await execute(db, actor, readInvoicePage, key)).toEqual({
    detail: { ...detail, settlement: history.settlement },
    payments: history.items,
  });
  await expect(
    execute(db, actor, reverseInvoicePayment, reverse(second.id, 3))
  ).rejects.toMatchObject(conflict);
  await execute(db, actor, reverseInvoicePayment, reverse(first.id, 3));
  expect((await list()).settlement).toEqual({ ...unpaid, paymentVersion: 4 });
});

it("validates payment fields and rejects drafts without changing the balance", async () => {
  const { actor, command, issue, key, reverse } = await example();
  for (const change of [
    { amountHalere: 0 },
    { amountHalere: -1 },
    { amountHalere: 0.1 },
    { amountHalere: "100" },
    { amountHalere: Number.MAX_SAFE_INTEGER + 1 },
    { amountHalere: 10_002 },
    { paidOn: "2002-02-29" },
    { paidOn: "2002-03-01T10:00:00Z" },
    { paidOn: "2999-01-01" },
    { method: "card" },
    { note: "a".repeat(501) },
    { note: "a\0b" },
    { requestId: "invalid" },
    { paymentVersion: -1 },
    { reversedAt: null },
  ]) {
    await expect(
      execute(db, actor, recordInvoicePayment, { ...command, ...change })
    ).rejects.toMatchObject(invalid);
  }
  expect(await execute(db, actor, listInvoicePayments, key)).toEqual({
    version: command.version,
    items: [],
    settlement: unpaid,
  });
  const payment = await execute(db, actor, recordInvoicePayment, {
    ...command,
    amountHalere: 1,
    note: "a".repeat(500),
  });
  expect(payment.amountHalere).toBe(1);

  const draft = { ...key, id: randomUUID() };
  await execute(db, actor, saveInvoiceDraft, { ...issue, ...draft, requestId: randomUUID() });
  expect((await execute(db, actor, readInvoice, draft)).settlement).toBeNull();
  await expect(execute(db, actor, listInvoicePayments, draft)).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, recordInvoicePayment, { ...command, ...draft, requestId: randomUUID() })
  ).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, reverseInvoicePayment, { ...reverse(payment.id, 0), ...draft })
  ).rejects.toMatchObject(conflict);
});

it("rejects stale document and payment versions independently and preserves payments across corrections", async () => {
  const { actor, command, key, correct, reverse, issued } = await example();
  const first = await execute(db, actor, recordInvoicePayment, command);
  await expect(
    execute(db, actor, recordInvoicePayment, { ...command, requestId: randomUUID() })
  ).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, reverseInvoicePayment, reverse(first.id, 0))
  ).rejects.toMatchObject(conflict);

  const reduced = await correct(3_999, 1);
  const overpaid = {
    paymentVersion: 1,
    paidHalere: 4_000,
    outstandingHalere: 0,
    overpaidHalere: 1,
    status: "overpaid",
  };
  expect((await execute(db, actor, readInvoice, key)).settlement).toEqual(overpaid);
  expect(await execute(db, actor, listInvoicePayments, key)).toEqual({
    version: reduced.version,
    items: [first],
    settlement: overpaid,
  });
  const previous = await execute(db, actor, readInvoice, { ...key, version: issued.version });
  expect(previous.invoice).toEqual(issued);
  expect(previous.settlement).toBeNull();
  const next = {
    ...command,
    requestId: randomUUID(),
    version: reduced.version,
    paymentVersion: 1,
    amountHalere: 1,
  };
  await expect(execute(db, actor, recordInvoicePayment, next)).rejects.toMatchObject(invalid);
  const raised = await correct(4_001, 1, reduced.version);
  await expect(execute(db, actor, recordInvoicePayment, next)).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, reverseInvoicePayment, reverse(first.id, 1))
  ).rejects.toMatchObject(conflict);
  await execute(db, actor, recordInvoicePayment, { ...next, version: raised.version });
  expect((await execute(db, actor, listInvoicePayments, key)).settlement).toEqual({
    paymentVersion: 2,
    paidHalere: 4_001,
    outstandingHalere: 0,
    overpaidHalere: 0,
    status: "paid",
  });
});

it("treats a zero total as settled without requiring a payment", async () => {
  const { actor, key, command, correct, organizationId } = await example();
  const free = await correct(0, 0);
  const settlement = { ...unpaid, status: "paid", outstandingHalere: 0 };
  expect((await execute(db, actor, readInvoice, key)).settlement).toEqual(settlement);
  const list = await execute(db, actor, listInvoices, { organizationId, status: "paid" });
  expect(list).toMatchObject({ total: 1, paidCount: 1, unpaidCount: 0, overdueCount: 0 });
  expect(list.items[0].settlement).toEqual(settlement);
  await expect(
    execute(db, actor, recordInvoicePayment, { ...command, version: free.version, amountHalere: 1 })
  ).rejects.toMatchObject(invalid);
});

it("records an actual refund only within the overpayment and preserves a nonnegative ledger", async () => {
  const { actor, key, command, correct, reverse } = await example();
  const first = await execute(db, actor, recordInvoicePayment, command);
  expect(first).not.toHaveProperty("refund");
  const request = {
    ...command,
    paymentVersion: 1,
    requestId: randomUUID(),
    paidOn: "2002-03-16",
    amountHalere: 100,
    refund: true,
  };
  await expect(execute(db, actor, recordInvoicePayment, request)).rejects.toMatchObject(invalid);
  const { version } = await correct(3_900, 1);
  const refund = { ...request, version };
  await expect(
    execute(db, actor, recordInvoicePayment, { ...refund, amountHalere: 101 })
  ).rejects.toMatchObject(invalid);
  const returned = await execute(db, actor, recordInvoicePayment, refund);
  expect(returned).toMatchObject({ refund: true, amountHalere: 100 });
  expect(await execute(db, actor, recordInvoicePayment, refund)).toEqual(returned);
  await expect(
    execute(db, actor, recordInvoicePayment, { ...refund, refund: false })
  ).rejects.toMatchObject(conflict);
  const list = () => execute(db, actor, listInvoicePayments, key);
  expect((await list()).settlement).toMatchObject({
    paymentVersion: 2,
    paidHalere: 3_900,
    overpaidHalere: 0,
    status: "paid",
  });
  await expect(
    execute(db, actor, reverseInvoicePayment, { ...reverse(first.id, 2), version })
  ).rejects.toMatchObject(conflict);
  await execute(db, actor, reverseInvoicePayment, { ...reverse(returned.id, 2), version });
  const history = await list();
  expect(history.items).toContainEqual({
    ...returned,
    reversedBy: "Test",
    reversedAt: expect.any(String),
  });
  expect(history.settlement).toMatchObject({
    paymentVersion: 3,
    paidHalere: 4_000,
    overpaidHalere: 100,
    status: "overpaid",
  });
});

it("deduplicates concurrent retries and rejects request ID reuse for different commands", async () => {
  const { actor, command, key, reverse, correct } = await example();
  const add = () => execute(db, actor, recordInvoicePayment, command);
  const [first, replay] = await Promise.all([add(), add()]);
  expect(replay).toEqual(first);
  const undo = reverse(first.id, 1);
  await expect(
    execute(db, actor, reverseInvoicePayment, { ...undo, requestId: command.requestId })
  ).rejects.toMatchObject(conflict);
  const remove = () => execute(db, actor, reverseInvoicePayment, undo);
  const [removed, repeated] = await Promise.all([remove(), remove()]);
  expect(repeated).toEqual(removed);
  const corrected = await correct(15_000, 2);
  expect((await add()).id).toBe(first.id);
  expect(await remove()).toEqual(removed);
  await expect(
    execute(db, actor, recordInvoicePayment, { ...command, note: "Different" })
  ).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, reverseInvoicePayment, { ...undo, paymentId: randomUUID() })
  ).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, listInvoicePayments, key)).toEqual({
    version: corrected.version,
    items: [expect.objectContaining(removed)],
    settlement: { ...unpaid, outstandingHalere: 15_000, paymentVersion: 2 },
  });
});

it("serializes competing writes even when the remaining balance would cover both", async () => {
  const { actor, command, key, reverse } = await example();
  const writes = await Promise.allSettled([
    execute(db, actor, recordInvoicePayment, command),
    execute(db, actor, recordInvoicePayment, { ...command, requestId: randomUUID() }),
  ]);
  expect(writes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(writes.find((result) => result.status === "rejected")?.reason).toMatchObject(conflict);
  const { items, settlement } = await execute(db, actor, listInvoicePayments, key);
  expect(items).toHaveLength(1);
  expect(settlement).toMatchObject({ paymentVersion: 1, paidHalere: 4_000 });
  const changes = await Promise.allSettled([
    execute(db, actor, reverseInvoicePayment, reverse(items[0].id, 1)),
    execute(db, actor, recordInvoicePayment, {
      ...command,
      requestId: randomUUID(),
      paymentVersion: 1,
    }),
  ]);
  expect(changes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(changes.find((result) => result.status === "rejected")?.reason).toMatchObject(conflict);
  const result = await execute(db, actor, listInvoicePayments, key);
  expect(result.settlement.paymentVersion).toBe(2);
  expect(result.settlement.paidHalere).toBe(changes[0].status === "fulfilled" ? 0 : 8_000);
});

it("isolates payments across invoices and profiles even with the same invoice UUID", async () => {
  const { actor, key, command, issue, prepare, other, reverse } = await example();
  const first = await execute(db, actor, recordInvoicePayment, command);
  const elsewhere = { ...key, organizationId: other };
  await expect(execute(db, actor, listInvoicePayments, elsewhere)).rejects.toMatchObject(missing);
  await expect(
    execute(db, actor, recordInvoicePayment, { ...command, ...elsewhere })
  ).rejects.toMatchObject(missing);
  await execute(db, actor, issueInvoice, {
    ...issue,
    ...elsewhere,
    invoice: await prepare(other),
    requestId: randomUUID(),
  });
  const different = { ...key, id: randomUUID() };
  await execute(db, actor, issueInvoice, { ...issue, ...different, requestId: randomUUID() });
  for (const target of [elsewhere, different]) {
    expect((await execute(db, actor, readInvoice, target)).settlement).toEqual(unpaid);
    expect((await execute(db, actor, listInvoicePayments, target)).items).toEqual([]);
    await expect(
      execute(db, actor, reverseInvoicePayment, { ...reverse(first.id, 0), ...target })
    ).rejects.toMatchObject(missing);
  }
  const otherPayment = await execute(db, actor, recordInvoicePayment, {
    ...command,
    ...elsewhere,
    amountHalere: 10_001,
  });
  expect(otherPayment.id).not.toBe(first.id);
  expect((await execute(db, actor, listInvoicePayments, key)).items).toEqual([first]);
  expect(
    (await execute(db, actor, listInvoices, { organizationId: key.organizationId, status: "paid" }))
      .total
  ).toBe(0);
  expect(
    (await execute(db, actor, listInvoices, { organizationId: other, status: "paid" })).total
  ).toBe(1);
});

it("separates invoice summaries, payment details and writes, including retries after role changes", async () => {
  const profile = await example();
  const { actor, command, key, reverse, memberId, organizationId } = profile;
  const invoices = await delegateGrant(profile, [
    "invoice:read",
    "invoice:write",
    "invoice:corrections:write",
  ]);
  const reader = await delegateGrant(profile, ["invoice:payments:read"]);
  const writer = await delegateGrant(profile, ["invoice:payments:write"]);
  await db.update(member).set({ role: "clerk" }).where(eq(member.id, memberId));
  await expect(execute(db, invoices, listInvoicePayments, key)).rejects.toMatchObject(denied);
  await expect(execute(db, writer, listInvoicePayments, key)).rejects.toMatchObject(denied);
  await expect(execute(db, reader, readInvoice, key)).rejects.toMatchObject(denied);
  for (const agent of [invoices, reader]) {
    await expect(execute(db, agent, recordInvoicePayment, command)).rejects.toMatchObject(denied);
  }
  const payment = await execute(db, writer, recordInvoicePayment, command);
  expect(payment.actor).toBe("Test · MCP");
  expect((await execute(db, reader, listInvoicePayments, key)).items).toEqual([payment]);
  const detail = await execute(db, invoices, readInvoice, key);
  const list = await execute(db, invoices, listInvoices, { organizationId });
  expect(detail.settlement).toMatchObject({ paidHalere: command.amountHalere });
  expect(list.items[0].settlement).toEqual(detail.settlement);
  expect(list.issuedSummary).toEqual({
    count: 1,
    paymentCount: 1,
    refundCount: 0,
    grossHalere: "10001",
    paidHalere: "4000",
    outstandingHalere: "6001",
    unpaidCount: 1,
    overdueCount: 1,
    overdueHalere: "6001",
  });
  expect(JSON.stringify([list, detail])).not.toContain(command.note);
  const undo = reverse(payment.id, 1);
  await expect(execute(db, reader, reverseInvoicePayment, undo)).rejects.toMatchObject(denied);
  const receipt = await execute(db, writer, reverseInvoicePayment, undo);
  expect(receipt).toEqual({ id: payment.id, invoiceId: key.id, reversedAt: expect.any(String) });
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  for (const current of [actor, writer]) {
    await expect(execute(db, current, recordInvoicePayment, command)).rejects.toMatchObject(denied);
    await expect(execute(db, current, reverseInvoicePayment, undo)).rejects.toMatchObject(denied);
  }
  for (const current of [actor, reader]) {
    const history = await execute(db, current, listInvoicePayments, key);
    expect(history.items[0]).toMatchObject({
      ...receipt,
      note: command.note,
      reversedBy: "Test · MCP",
    });
  }
});

it("filters and counts outstanding and settled invoices, excluding drafts and fully paid overdue dates", async () => {
  const { actor, key, organizationId, issue, command, correct, reverse } = await example();
  const create = (orderNumber: string, dueDate = issue.invoice.dueDate) =>
    execute(db, actor, issueInvoice, {
      ...issue,
      id: randomUUID(),
      requestId: randomUUID(),
      invoice: { ...issue.invoice, orderNumber, dueDate },
    });
  const draft = await execute(db, actor, saveInvoiceDraft, {
    ...issue,
    id: randomUUID(),
    requestId: randomUUID(),
  });
  const late = await create("Late");
  const due = await create("Today", pragueToday());
  const partial = await create("Match partial");
  const paid = await create("Match paid");
  await execute(db, actor, recordInvoicePayment, {
    ...command,
    id: partial.id,
    requestId: randomUUID(),
  });
  const full = await execute(db, actor, recordInvoicePayment, {
    ...command,
    id: paid.id,
    requestId: randomUUID(),
    amountHalere: paid.totals.grossHalere,
  });
  await execute(db, actor, recordInvoicePayment, command);
  await correct(3_999, 1);
  const list = (status: string, search = "") =>
    execute(db, actor, listInvoices, { organizationId, status, search });
  const all = await list("all");
  expect(all).toMatchObject({
    total: 6,
    issuedCount: 5,
    // The overpayment on the corrected invoice must not reduce the other balances.
    issuedSummary: {
      count: 5,
      paymentCount: 3,
      refundCount: 0,
      grossHalere: "44003",
      paidHalere: "18001",
      outstandingHalere: "26003",
      unpaidCount: 3,
      overdueCount: 2,
      overdueHalere: "16002",
    },
    draftCount: 1,
    unpaidCount: 3,
    paidCount: 2,
    overdueCount: 2,
  });
  expect(all.items.find((row) => row.id === draft.id)?.settlement).toBeNull();
  expect((await list("draft")).issuedSummary).toEqual({
    count: 0,
    paymentCount: 0,
    refundCount: 0,
    grossHalere: "0",
    paidHalere: "0",
    outstandingHalere: "0",
    unpaidCount: 0,
    overdueCount: 0,
    overdueHalere: "0",
  });
  expect(all.items.find((row) => row.id === key.id)?.settlement).toMatchObject({
    status: "overpaid",
    paidHalere: 4_000,
    outstandingHalere: 0,
    overpaidHalere: 1,
  });
  for (const [status, ids] of [
    ["unpaid", [late.id, due.id, partial.id]],
    ["paid", [paid.id, key.id]],
    ["overdue", [late.id, partial.id]],
  ] as const) {
    const result = await list(status);
    expect(result.total).toBe(ids.length);
    expect(result.items.map((row) => row.id).sort()).toEqual([...ids].sort());
  }
  const filtered = await list("paid", "match");
  expect(filtered).toMatchObject({
    total: 1,
    issuedCount: 2,
    issuedSummary: {
      count: 1,
      grossHalere: "10001",
      paidHalere: "10001",
      outstandingHalere: "0",
      unpaidCount: 0,
      overdueCount: 0,
      overdueHalere: "0",
    },
    draftCount: 0,
    paidCount: 1,
    unpaidCount: 1,
    overdueCount: 1,
  });
  expect(filtered.items[0].id).toBe(paid.id);
  await execute(db, actor, reverseInvoicePayment, { ...reverse(full.id, 1), id: paid.id });
  expect(await list("overdue", "match")).toMatchObject({
    total: 2,
    paidCount: 0,
    unpaidCount: 2,
    issuedSummary: {
      count: 2,
      paymentCount: 1,
      refundCount: 0,
      grossHalere: "20002",
      paidHalere: "4000",
      outstandingHalere: "16002",
      unpaidCount: 2,
      overdueCount: 2,
      overdueHalere: "16002",
    },
  });
});

it("reconciles an imported selection exactly across pages beyond Number precision", async () => {
  const { actor, organizationId, issue, command } = await example();
  const source = "archivace";
  const imported = [];
  for (const [index, amount] of [Number.MAX_SAFE_INTEGER, 2, 500].entries()) {
    const item = { ...issue.invoice.items[0], priceHalere: 1, quantity: String(amount) };
    const record = await execute(db, actor, importInvoice, {
      ...issue,
      source,
      externalId: String(index),
      number: "FB-" + index,
      tags: [{ name: index === 2 ? "other" : "history" }],
      id: randomUUID(),
      requestId: randomUUID(),
      invoice: { ...issue.invoice, items: [item] },
    });
    imported.push(record);
  }
  const selection = { organizationId, source, tag: "History", limit: 1 };
  const list = (offset: number) => execute(db, actor, listInvoices, { ...selection, offset });
  const exact = "9007199254740993";
  const expected = {
    count: 2,
    paymentCount: 0,
    refundCount: 0,
    grossHalere: exact,
    paidHalere: "0",
    outstandingHalere: exact,
    unpaidCount: 2,
    overdueCount: 2,
    overdueHalere: exact,
  };
  const first = await list(0);
  expect(first.issuedSummary).toEqual(expected);
  const second = await list(1);
  expect(second.issuedSummary).toEqual(expected);
  expect(second.items[0].id).not.toBe(first.items[0].id);
  for (const row of imported) {
    await execute(db, actor, recordInvoicePayment, {
      ...command,
      id: row.id,
      requestId: randomUUID(),
      amountHalere: row.totals.grossHalere,
    });
  }
  expect(await list(2)).toMatchObject({
    items: [],
    issuedSummary: {
      ...expected,
      paymentCount: 2,
      paidHalere: exact,
      outstandingHalere: "0",
      unpaidCount: 0,
      overdueCount: 0,
      overdueHalere: "0",
    },
  });
  expect(
    await execute(db, actor, listInvoices, { organizationId, source, externalId: "2" })
  ).toMatchObject({
    issuedSummary: { count: 1, grossHalere: "500", paidHalere: "500", outstandingHalere: "0" },
  });
});

it("requires a reviewed balance for amount corrections and recovers receipts after a later payment", async () => {
  const { actor, command, key, issue } = await example();
  const amount = {
    ...key,
    version: 1,
    requestId: randomUUID(),
    invoice: { ...issue.invoice, items: [{ ...issue.invoice.items[0], priceHalere: 5000 }] },
  };
  await execute(db, actor, recordInvoicePayment, command);
  for (const paymentVersion of [0, undefined]) {
    await expect(
      execute(db, actor, correctInvoice, { ...amount, paymentVersion })
    ).rejects.toMatchObject({
      code: "conflict",
      issues: [{ field: "paymentVersion", code: "stale" }],
    });
  }
  const note = await execute(db, actor, correctInvoice, {
    ...amount,
    paymentVersion: 0,
    invoice: { ...issue.invoice, note: "Změna textu" },
  });
  const reviewed = { ...amount, version: note.version, paymentVersion: 1, requestId: randomUUID() };
  const saved = await execute(db, actor, correctInvoice, reviewed);
  await execute(db, actor, recordInvoicePayment, {
    ...command,
    version: saved.version,
    amountHalere: 1000,
    paymentVersion: 1,
    requestId: randomUUID(),
  });
  expect(await execute(db, actor, correctInvoice, reviewed)).toEqual(saved);
});
