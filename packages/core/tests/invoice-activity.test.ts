import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { readDashboard } from "../src/dashboard-operations.ts";
import { readInvoiceActivity, readInvoiceActivityRows } from "../src/invoice-list-operations.ts";
import {
  correctInvoice,
  issueCreditNote,
  issueInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { recordInvoicePayment, reverseInvoicePayment } from "../src/invoice-payment-operations.ts";
import { updateInvoiceTags } from "../src/invoice-tag-operations.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { customerBillingFixture } from "./customer-billing-fixture.ts";
import { db, delegateGrant } from "./profile-fixture.ts";

// The fixture is at midnight in Prague on January 1 while UTC is still in December.
it("dates credits by issue and refunds by payment, even on last year's invoices", async () => {
  const { actor, organizationId, issue, pay } = await customerBillingFixture();
  const original = await issue(1000);
  await pay(original, 400, "2040-12-01");
  await pay(original, 600, "2040-12-31", 1);
  const key = { organizationId, id: original.id, version: original.version };
  const credit = await execute(db, actor, issueCreditNote, {
    ...key,
    paymentVersion: 2,
    requestId: randomUUID(),
    issueDate: "2041-01-01",
    taxDate: "",
    reason: "Vrácené zboží",
    lines: [{ id: original.items[0].id, netHalere: 300 }],
  });
  const refund = await execute(db, actor, recordInvoicePayment, {
    ...key,
    paymentVersion: 3,
    requestId: randomUUID(),
    paidOn: "2041-01-01",
    method: "bank",
    refund: true,
    amountHalere: 300,
  });

  const january = { organizationId, period: "month" };
  const december = { organizationId, period: "previousMonth" };
  const range = { today: "2041-01-01", from: "2041-01-01", to: "2041-01-01" };
  expect(await execute(db, actor, readInvoiceActivity, december)).toEqual({
    today: "2041-01-01",
    from: "2040-12-01",
    to: "2040-12-31",
    count: 1,
    grossHalere: "1000",
    paidHalere: "1000",
    paymentCount: 2,
    refundCount: 0,
  });
  const summary = await execute(db, actor, readInvoiceActivity, january);
  expect(summary).toEqual({
    ...range,
    count: 1,
    grossHalere: "-300",
    paidHalere: "-300",
    paymentCount: 0,
    refundCount: 1,
  });
  expect(await execute(db, actor, readInvoiceActivity, { organizationId })).toEqual(summary);
  expect(
    await execute(db, actor, readInvoiceActivity, {
      organizationId,
      from: range.from,
      to: range.to,
    })
  ).toEqual(summary);
  const activity = (kind: string) =>
    execute(db, actor, readInvoiceActivityRows, { ...january, kind });
  const common = { date: "2041-01-01", amountHalere: "-300", customerName: "Pekárna" };
  expect(await activity("invoiced")).toEqual({
    ...range,
    items: [
      {
        ...common,
        type: "credit",
        id: credit.id,
        number: credit.number,
        issueDate: credit.issueDate,
      },
    ],
    hasMore: false,
  });
  expect(await activity("received")).toEqual({
    ...range,
    items: [
      {
        ...common,
        type: "refund",
        id: original.id,
        paymentId: refund.id,
        number: original.number,
        issueDate: original.issueDate,
      },
    ],
    hasMore: false,
  });
});

it("reconciles an inclusive custom range for one customer across delegated pages", async () => {
  const profile = await customerBillingFixture();
  const { actor, organizationId, key, create, issue, pay } = profile;
  const delegate = await delegateGrant(profile, ["invoice:read", "invoice:payments:read"]);
  const from = "2040-12-09";
  const to = "2040-12-15";
  const input = { ...key, from, to };
  const namesake = await issue(750, {
    customer: copyCustomer(organizationId, await create()),
    issueDate: from,
  });
  await pay(namesake, 750, from);
  const older = await issue(10);
  await pay(older, 1, "2040-12-08");
  const early = await pay(older, 4, from, 1);
  const first = await issue(Number.MAX_SAFE_INTEGER, { issueDate: from });
  const second = await issue(2, { issueDate: to });
  const late = await pay(first, Number.MAX_SAFE_INTEGER, to);
  await pay(second, 2, "2040-12-16");

  const summary = await execute(db, delegate, readInvoiceActivity, input);
  expect(summary).toEqual({
    today: "2041-01-01",
    from,
    to,
    count: 2,
    grossHalere: "9007199254740993",
    paidHalere: "9007199254740995",
    paymentCount: 2,
    refundCount: 0,
  });
  expect(await execute(db, actor, readInvoiceActivity, input)).toEqual(summary);
  for (const kind of ["invoiced", "received"]) {
    const page = (offset: number) =>
      execute(db, delegate, readInvoiceActivityRows, { ...input, kind, offset, limit: 1 });
    const newest = await page(0);
    const oldest = await page(1);
    expect(newest).toMatchObject({ from, to, hasMore: true });
    expect(oldest).toMatchObject({ from, to, hasMore: false });
    const items = [...newest.items, ...oldest.items];
    expect(items).toMatchObject(
      kind === "invoiced"
        ? [
            { type: "invoice", id: second.id, date: to },
            { type: "invoice", id: first.id, date: from },
          ]
        : [
            { type: "payment", id: first.id, date: to, paymentId: late.id },
            { type: "payment", id: older.id, date: from, paymentId: early.id },
          ]
    );
    const total = items.reduce((sum, item) => sum + BigInt(item.amountHalere), 0n);
    expect(String(total)).toBe(kind === "invoiced" ? summary.grossHalere : summary.paidHalere);
    expect(JSON.stringify(items)).not.toContain("Private");
    expect(await page(2)).toMatchObject({ hasMore: false, items: [] });
  }
});

it("rejects ambiguous, incomplete, reversed and future ranges and invalid paging", async () => {
  const { actor, organizationId } = await customerBillingFixture();
  const from = "2040-12-15";
  const to = "2040-12-16";
  for (const window of [
    { period: "all", from, to },
    { from },
    { to },
    { from: to, to: from },
    { from, to: "2041-01-02" },
  ]) {
    const input = { organizationId, ...window };
    await expect(execute(db, actor, readInvoiceActivity, input)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(
      execute(db, actor, readInvoiceActivityRows, { ...input, kind: "invoiced" })
    ).rejects.toMatchObject({ code: "invalid_input" });
  }
  for (const page of [{ limit: 0 }, { limit: 101 }, { offset: -1 }]) {
    await expect(
      execute(db, actor, readInvoiceActivityRows, { organizationId, kind: "received", ...page })
    ).rejects.toMatchObject({ code: "invalid_input" });
  }
});

it("uses the current status, search and tag for both summaries and rows", async () => {
  const { actor, organizationId, issue, pay, write } = await customerBillingFixture();
  const partiallyPaid = await issue(500);
  const paid = await issue(500);
  const untagged = await issue(900);
  const draft = await execute(db, actor, saveInvoiceDraft, write(100));
  await execute(db, actor, updateInvoiceTags, {
    organizationId,
    ids: [partiallyPaid.id, paid.id, draft.id],
    add: [{ name: "Kurzy" }],
  });
  await pay(untagged, 50, "2040-12-31");
  await pay(partiallyPaid, 100, "2040-12-31");
  const mistaken = await pay(partiallyPaid, 400, "2040-12-31", 1);
  await execute(db, actor, reverseInvoicePayment, {
    organizationId,
    id: partiallyPaid.id,
    version: partiallyPaid.version,
    paymentVersion: 2,
    paymentId: mistaken.id,
    requestId: randomUUID(),
  });
  // Paid in January: it no longer matches an overdue filter on December issues.
  await pay(paid, 500, "2041-01-01");
  const input = {
    organizationId,
    period: "previousYear",
    status: "overdue",
    search: "pekarna",
    tag: "kurzy",
  };
  expect(await execute(db, actor, readInvoiceActivity, input)).toMatchObject({
    count: 1,
    grossHalere: "500",
    paymentCount: 1,
    paidHalere: "100",
  });
  for (const [kind, amountHalere] of [
    ["invoiced", "500"],
    ["received", "100"],
  ]) {
    const result = await execute(db, actor, readInvoiceActivityRows, { ...input, kind });
    expect(result.items).toMatchObject([{ id: partiallyPaid.id, amountHalere }]);
  }
  const paidOnly = await execute(db, actor, readInvoiceActivity, { ...input, status: "paid" });
  expect(paidOnly).toMatchObject({ count: 1, grossHalere: "500", paidHalere: "0" });
  for (const filter of [{ status: "draft" }, { search: "Jiný odběratel" }]) {
    const empty = await execute(db, actor, readInvoiceActivity, { ...input, ...filter });
    expect(empty).toMatchObject({ count: 0, grossHalere: "0", paymentCount: 0, paidHalere: "0" });
  }
});

it("orders same-day documents like the dashboard across page boundaries", async () => {
  const { actor, organizationId, write } = await customerBillingFixture();
  const [latest, edited, lower, higher] = Array.from({ length: 4 }, () => randomUUID()).sort();
  const issue = (id: string) => execute(db, actor, issueInvoice, { ...write(100), id });
  // Assign invoice numbers in the opposite order to the final ID tie-breaker.
  for (const id of [higher, lower, edited]) await issue(id);
  vi.setSystemTime(Date.now() + 1);
  await issue(latest);
  vi.setSystemTime(Date.now() + 1);
  await execute(db, actor, correctInvoice, { ...write(150), id: edited, version: 1 });
  const { recent } = await execute(db, actor, readDashboard, { organizationId });
  const page = (offset: number) =>
    execute(db, actor, readInvoiceActivityRows, {
      organizationId,
      period: "all",
      kind: "invoiced",
      limit: 3,
      offset,
    });
  const rows = [...(await page(0)).items, ...(await page(3)).items];
  expect(rows.map((row) => row.id)).toEqual([latest, edited, higher, lower]);
  expect(rows.map((row) => row.id)).toEqual(recent.map((row) => row.id));
});

it("pages individual same-day payments without losing rows or counting the invoice twice", async () => {
  const { actor, organizationId, issue, pay } = await customerBillingFixture();
  const invoice = await issue(231);
  for (let i = 0; i < 21; i++) await pay(invoice, i + 1, "2040-12-20", i);
  const input = { organizationId, period: "all" };
  expect(await execute(db, actor, readInvoiceActivity, input)).toMatchObject({
    count: 1,
    grossHalere: "231",
    paymentCount: 21,
    paidHalere: "231",
  });
  const page = (offset: number) =>
    execute(db, actor, readInvoiceActivityRows, { ...input, kind: "received", offset });
  const first = await page(0);
  const last = await page(20);
  expect(first.items).toHaveLength(20);
  expect(first.hasMore).toBe(true);
  expect(last.items).toHaveLength(1);
  expect(last.hasMore).toBe(false);
  const amounts = [...first.items, ...last.items].map(({ amountHalere }) => amountHalere);
  expect(new Set(amounts)).toEqual(new Set(Array.from({ length: 21 }, (_, i) => String(i + 1))));
});

it("scopes both sides of the payment join and requires invoice and payment read access", async () => {
  const profile = await customerBillingFixture();
  const { actor, organizationId, issue, pay, setup, other } = profile;
  const local = await issue(500);
  const foreign = await setup(other);
  const sameId = await execute(db, actor, issueInvoice, { ...foreign.write(750), id: local.id });
  await pay(sameId, 750, "2040-12-15");
  const input = { organizationId, period: "all" };
  const query = { ...input, kind: "received" };
  expect(await execute(db, actor, readInvoiceActivity, input)).toMatchObject({
    count: 1,
    grossHalere: "500",
    paymentCount: 0,
    paidHalere: "0",
  });
  expect(await execute(db, actor, readInvoiceActivityRows, query)).toEqual({
    today: "2041-01-01",
    from: null,
    to: "2041-01-01",
    items: [],
    hasMore: false,
  });
  const payment = await pay(local, 100, "2040-12-15");
  const delegate = await delegateGrant(profile, ["invoice:read", "invoice:payments:read"]);
  const received = await execute(db, delegate, readInvoiceActivityRows, {
    ...query,
    status: "unpaid",
  });
  expect(received.items).toMatchObject([
    { type: "payment", id: local.id, paymentId: payment.id, amountHalere: "100" },
  ]);
  await expect(
    execute(db, delegate, readInvoiceActivityRows, { ...query, organizationId: other })
  ).rejects.toMatchObject({ code: "access_denied" });
  for (const scope of ["invoice:read", "invoice:payments:read"]) {
    const limited = await delegateGrant(profile, [scope]);
    await expect(execute(db, limited, readInvoiceActivity, input)).rejects.toMatchObject({
      code: "access_denied",
    });
    await expect(execute(db, limited, readInvoiceActivityRows, query)).rejects.toMatchObject({
      code: "access_denied",
    });
  }
});
