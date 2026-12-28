import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { readInvoiceActivity, readInvoiceActivityRows } from "../src/invoice-list-operations.ts";
import { issueCreditNote, issueInvoice, saveInvoiceDraft } from "../src/invoice-operations.ts";
import { recordInvoicePayment, reverseInvoicePayment } from "../src/invoice-payment-operations.ts";
import { updateInvoiceTags } from "../src/invoice-tag-operations.ts";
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
  await execute(db, actor, recordInvoicePayment, {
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
  expect(await execute(db, actor, readInvoiceActivity, december)).toEqual({
    today: "2041-01-01",
    count: 1,
    grossHalere: "1000",
    paidHalere: "1000",
    paymentCount: 2,
    refundCount: 0,
  });
  expect(await execute(db, actor, readInvoiceActivity, january)).toEqual({
    today: "2041-01-01",
    count: 1,
    grossHalere: "-300",
    paidHalere: "-300",
    paymentCount: 0,
    refundCount: 1,
  });
  const activity = (kind: string) =>
    execute(db, actor, readInvoiceActivityRows, { ...january, kind });
  const common = { date: "2041-01-01", amountHalere: "-300", customerName: "Pekárna" };
  expect(await activity("invoiced")).toEqual({
    items: [{ ...common, id: credit.id, number: credit.number, issueDate: credit.issueDate }],
    hasMore: false,
  });
  expect(await activity("received")).toEqual({
    items: [{ ...common, id: original.id, number: original.number, issueDate: original.issueDate }],
    hasMore: false,
  });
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
    items: [],
    hasMore: false,
  });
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
