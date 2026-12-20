import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { member } from "@cinkbot/db";
import { createCustomer, updateCustomer } from "../src/directory-operations.ts";
import {
  correctInvoice,
  exportInvoices,
  issueInvoice,
  prepareInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { recordInvoicePayment, reverseInvoicePayment } from "../src/invoice-payment-operations.ts";
import { copyCustomer, invoiceExportInput, type InvoiceInput } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { updateSupplierSettings } from "../src/supplier-operations.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const conflict = { code: "conflict" };
const denied = { code: "access_denied" };

async function example() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const period = { organizationId, from: "2000-02-01", to: "2000-02-29" };
  const settings = await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Studio"),
    ico: "01234567",
    street: "U Lesa 8",
    city: "Písek",
    postalCode: "397 01",
  });
  const customer = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Pekárna",
    note: "Private customer note",
  });
  const line = {
    id: randomUUID(),
    sourceId: null,
    sourceVersion: null,
    quantity: "1",
    vatRate: 0,
    name: "Návrh",
    description: "",
    unit: "ks",
    priceHalere: 10_001,
  };
  const invoice = {
    ...(await execute(db, actor, prepareInvoice, { organizationId })),
    paymentMethod: "cash" as const,
    customer: copyCustomer(organizationId, customer),
    issueDate: period.from,
    dueDate: "2000-03-15",
    items: [line],
  };
  const write = (patch: Partial<InvoiceInput> = {}) => ({
    organizationId,
    id: randomUUID(),
    version: 0,
    requestId: randomUUID(),
    invoice: { ...invoice, ...patch },
  });
  const issue = (patch?: Partial<InvoiceInput>) => execute(db, actor, issueInvoice, write(patch));
  return { ...profile, period, settings, customer, line, write, issue };
}

it("exports issued invoices only and selects inclusive calendar dates from each saved revision", async () => {
  const { actor, organizationId, period, write, issue, customer, settings } = await example();
  await execute(db, actor, saveInvoiceDraft, write());
  const last = await issue({ issueDate: period.to });
  const first = await issue({ taxDate: "2000-01-31" });
  await issue({ issueDate: "2000-01-31" });
  await execute(db, actor, updateSupplierSettings, {
    ...settings,
    vatStatus: "payer",
    dic: "CZ01234567",
  });
  const { supplier } = await execute(db, actor, prepareInvoice, { organizationId });
  const march = await issue({ supplier, issueDate: "2000-03-01", taxDate: period.to });
  const { archived: _, ...fields } = customer;
  await execute(db, actor, updateCustomer, { ...fields, name: "New name" });

  const issued = await execute(db, actor, exportInvoices, period);
  expect(issued.items.map((row) => row.id)).toEqual([first.id, last.id]);
  expect(issued.items[0].customer?.fields.name).toBe("Pekárna");
  expect(issued.items[0].supplier.fields.vatStatus).toBe("nonpayer");
  const tax = await execute(db, actor, exportInvoices, { ...period, dateBy: "tax" });
  expect(tax.items.map((row) => row.id)).toEqual([first.id, last.id, march.id]);
  expect(tax.items.map((row) => row.taxDate)).toEqual(["", "", period.to]);
  expect(tax).toMatchObject({ total: 3, grossHalere: "30003" });
  const day = await execute(db, actor, exportInvoices, { ...period, from: period.to });
  expect(day.items.map((row) => row.id)).toEqual([last.id]);
});

it("detects invoices entering a period after correction, regardless of the original numbering year", async () => {
  const { actor, period, write, issue } = await example();
  const empty = await execute(db, actor, exportInvoices, period);
  const outside = await issue({ issueDate: "1999-12-31" });
  const selection = { ...period, snapshot: empty.snapshot };
  expect(await execute(db, actor, exportInvoices, selection)).toEqual(empty);
  await execute(db, actor, correctInvoice, {
    ...write(),
    id: outside.id,
    version: outside.version,
  });
  await expect(execute(db, actor, exportInvoices, selection)).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, exportInvoices, period)).toMatchObject({
    total: 1,
    items: [{ id: outside.id, issueDate: period.from, number: outside.number, version: 2 }],
  });
});

it("keeps a full-period exact total beyond Number precision across pages and rejects stale versions", async () => {
  const { actor, period, line, write, issue } = await example();
  const items = [{ ...line, quantity: "100", priceHalere: 90_000_000_000_001 }];
  const first = await issue({ items });
  const next = await issue({ items });
  const last = await issue({ items: [{ ...line, priceHalere: 1 }] });
  const preview = await execute(db, actor, exportInvoices, { ...period, limit: 1 });
  expect(preview).toMatchObject({
    total: 3,
    grossHalere: "18000000000000201",
    items: [{ id: first.id }],
  });
  const page = { ...period, offset: 1, snapshot: preview.snapshot };
  const rest = await execute(db, actor, exportInvoices, page);
  expect(rest.snapshot).toBe(preview.snapshot);
  expect(rest.grossHalere).toBe(preview.grossHalere);
  expect(rest.items.map((row) => row.id)).toEqual([next.id, last.id]);
  await expect(
    execute(db, actor, exportInvoices, { ...page, search: "pekarna" })
  ).rejects.toMatchObject(conflict);
  await execute(db, actor, correctInvoice, {
    ...write({ items, note: "Revised" }),
    id: first.id,
    version: first.version,
  });
  await expect(execute(db, actor, exportInvoices, page)).rejects.toMatchObject(conflict);
  const updated = await execute(db, actor, exportInvoices, period);
  expect(updated.items[0]).toMatchObject({ id: first.id, version: 2, note: "Revised" });
  expect(updated.total).toBe(3);
  expect(updated.grossHalere).toBe(preview.grossHalere);
  expect(updated.snapshot).not.toBe(preview.snapshot);
});

it("matches list filters and invalidates a snapshot even when reversing a payment restores the balance", async () => {
  const { actor, organizationId, period, issue } = await example();
  const { id, version } = await issue();
  await issue({ dueDate: "2999-01-01" });
  const filters = { ...period, status: "unpaid", search: "PEKARNA" };
  const original = await execute(db, actor, exportInvoices, filters);
  expect(original.total).toBe(2);
  const key = { organizationId, id, version };
  const pay = (paymentVersion: number, amountHalere: number) =>
    execute(db, actor, recordInvoicePayment, {
      ...key,
      paymentVersion,
      amountHalere,
      paidOn: "2000-04-01",
      method: "cash",
      note: "Private payment note",
      requestId: randomUUID(),
    });
  const payment = await pay(0, 10_000);
  const partial = await execute(db, actor, exportInvoices, { ...filters, status: "overdue" });
  expect(partial).toMatchObject({
    total: 1,
    grossHalere: "10001",
    items: [{ id, settlement: { status: "partial", paidHalere: 10_000, outstandingHalere: 1 } }],
  });
  expect(JSON.stringify(partial)).not.toContain("Private");
  await execute(db, actor, reverseInvoicePayment, {
    ...key,
    paymentVersion: 1,
    paymentId: payment.id,
    requestId: randomUUID(),
  });
  await expect(
    execute(db, actor, exportInvoices, { ...filters, snapshot: original.snapshot })
  ).rejects.toMatchObject(conflict);
  await pay(2, 10_001);
  expect(await execute(db, actor, exportInvoices, { ...filters, status: "paid" })).toMatchObject({
    total: 1,
    items: [{ id, settlement: { status: "paid" } }],
  });
  expect(await execute(db, actor, exportInvoices, { ...filters, status: "overdue" })).toMatchObject(
    {
      total: 0,
      grossHalere: "0",
      items: [],
    }
  );
});

it("scopes exports and snapshot tokens to the profile and requires invoice read access on every page", async () => {
  const profile = await example();
  const { actor, other, memberId, issue, period } = profile;
  const invoice = await issue();
  const reader = await delegateGrant(profile, ["invoice:read"]);
  const directory = await delegateGrant(profile, ["directory:read"]);
  const otherPeriod = { ...period, organizationId: other };
  expect(await execute(db, actor, exportInvoices, otherPeriod)).toMatchObject({
    total: 0,
    items: [],
  });
  await expect(execute(db, reader, exportInvoices, otherPeriod)).rejects.toMatchObject(denied);
  await expect(execute(db, directory, exportInvoices, period)).rejects.toMatchObject(denied);
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  const result = await execute(db, actor, exportInvoices, period);
  expect(result.items.map((row) => row.id)).toEqual([invoice.id]);
  expect(await execute(db, reader, exportInvoices, period)).toEqual(result);
  await db.delete(member).where(eq(member.id, memberId));
  await expect(
    execute(db, reader, exportInvoices, { ...period, snapshot: result.snapshot })
  ).rejects.toMatchObject(denied);
});

it("rejects malformed or inverted periods, draft selection and unbounded pages", () => {
  const period = { organizationId: randomUUID(), from: "2025-02-01", to: "2025-02-28" };
  expect(invoiceExportInput.parse(period)).toMatchObject({
    dateBy: "issue",
    status: "issued",
    offset: 0,
    limit: 50,
  });
  for (const patch of [
    { from: "2025-02-29" },
    { to: "2025-01-31" },
    { dateBy: "due" },
    { status: "draft" },
    { status: "all" },
    { offset: -1 },
    { limit: 0 },
    { limit: 101 },
  ]) {
    expect(invoiceExportInput.safeParse({ ...period, ...patch }).success).toBe(false);
  }
});
