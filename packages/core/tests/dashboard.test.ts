import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readDashboard, readOverview, readOwnerDashboard } from "../src/dashboard-operations.ts";
import {
  createCustomer,
  setCustomerArchived,
  updateCustomer,
} from "../src/directory-operations.ts";
import type { Customer } from "../src/directory.ts";
import {
  correctInvoice,
  importInvoice,
  issueCreditNote,
  issueInvoice,
  listInvoices,
  prepareInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { recordInvoicePayment, reverseInvoicePayment } from "../src/invoice-payment-operations.ts";
import { copyCustomer, type Invoice } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { readSupplierSettings, updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

// Prague has crossed midnight and entered July while UTC is still in June.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2040-06-30T22:30:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

async function example() {
  const profile = await fixture();
  const { actor, organizationId, other } = profile;
  const read = () => execute(db, actor, readDashboard, { organizationId });
  async function setup(id = organizationId) {
    await execute(db, actor, updateSupplierSettings, {
      ...defaultSupplierSettings(id, "Školení"),
      ico: "01234567",
      street: "U Lesa 8",
      city: "Písek",
      postalCode: "397 01",
    });
    const create = (name: string) =>
      execute(db, actor, createCustomer, { organizationId: id, name });
    const customer = await create("Pekárna");
    const base = await execute(db, actor, prepareInvoice, { organizationId: id });
    function form(
      issueDate: string,
      gross: number,
      buyer: Customer = customer,
      dueDate = issueDate
    ) {
      return {
        ...base,
        customer: copyCustomer(id, buyer),
        paymentMethod: "cash" as const,
        issueDate,
        dueDate,
        items: [
          {
            id: randomUUID(),
            sourceId: null,
            sourceVersion: null,
            quantity: String(gross || 1),
            vatRate: 0,
            name: "Přednáška",
            description: "",
            unit: "ks",
            priceHalere: gross ? 1 : 0,
          },
        ],
      };
    }
    function issue(invoice: ReturnType<typeof form>, invoiceId: string = randomUUID()) {
      // Make issuance order independent of backdating, corrections and UUIDs.
      vi.setSystemTime(Date.now() + 1000);
      return execute(db, actor, issueInvoice, {
        organizationId: id,
        id: invoiceId,
        invoice,
        version: 0,
        requestId: randomUUID(),
      });
    }
    return { customer, create, form, issue };
  }
  function pay(
    { id, organizationId, version }: Invoice,
    paidOn: string,
    amountHalere: number,
    paymentVersion = 0
  ) {
    return execute(db, actor, recordInvoicePayment, {
      organizationId,
      id,
      version,
      paymentVersion,
      requestId: randomUUID(),
      method: "bank",
      amountHalere,
      paidOn,
      note: "Internal payment details",
    });
  }
  return { ...profile, setup, read, pay, ...(await setup()) };
}

it("only adds settings for the owner when the setup panel is visible", async () => {
  const profile = await example();
  const { actor, organizationId, issue, form, read } = profile;
  const load = () => execute(db, actor, readOwnerDashboard, { organizationId });
  const empty = await load();
  expect(empty.settings?.nextNumber).toBe(1);
  await issue(form("2040-07-01", 100));
  expect(await load()).toEqual({ dashboard: await read(), settings: null });

  const current = await execute(db, actor, readSupplierSettings, { organizationId });
  await execute(db, actor, updateSupplierSettings, { ...current, street: "" });
  expect((await load()).settings).toMatchObject({ street: "", nextNumber: 2 });
  const limited = await delegateGrant(profile, ["dashboard:read"]);
  await expect(execute(db, limited, readOwnerDashboard, { organizationId })).rejects.toMatchObject({
    code: "access_denied",
  });
});

it("returns a complete empty calendar and counts drafts without including their contents", async () => {
  const { actor, organizationId, read, form } = await example();
  await execute(db, actor, saveInvoiceDraft, {
    organizationId,
    id: randomUUID(),
    version: 0,
    requestId: randomUUID(),
    invoice: form("2040-01-01", 100),
  });
  const result = await read();
  const empty = (period: string) => ({
    period,
    invoicedHalere: "0",
    receivedHalere: "0",
    invoiceCount: 0,
    paymentCount: 0,
  });
  expect(result).toEqual({
    today: "2040-07-01",
    from: "2040-01-01",
    to: "2040-07-01",
    period: "year",
    rows: Array.from({ length: 7 }, (_, i) => empty("2040-0" + (i + 1))),
    refundCount: 0,
    totals: { count: 0, grossHalere: "0", paidHalere: "0", paymentCount: 0, refundCount: 0 },
    draftCount: 1,
    outstanding: { count: 0, amountHalere: "0" },
    overdue: { count: 0, amountHalere: "0", oldestDueDate: null },
    months: Array.from({ length: 12 }, (_, i) => empty("2040-" + String(i + 1).padStart(2, "0"))),
    years: ["2036", "2037", "2038", "2039", "2040"].map(empty),
    customerCount: 0,
    topCustomers: [],
    due: [],
    recent: [],
    inactiveCustomers: [],
  });
});

it("groups invoices and unreversed receipts by their own dates across calendar boundaries", async () => {
  const { actor, organizationId, issue, form, pay, read } = await example();
  const old = await issue(form("2035-09-10", 1000));
  await pay(old, "2040-01-03", 100);
  await pay(await issue(form("2036-01-01", 500)), "2036-01-31", 500);
  const previous = await issue(form("2039-12-31", 700));
  await pay(previous, "2039-12-31", 200);
  await pay(previous, "2040-01-01", 300, 1);
  await pay(previous, "2040-07-01", 100, 2);
  const current = await issue(form("2040-06-30", 800));
  const reversed = await pay(current, "2040-06-30", 50);
  await execute(db, actor, reverseInvoicePayment, {
    organizationId,
    id: current.id,
    version: current.version,
    paymentVersion: 1,
    requestId: randomUUID(),
    paymentId: reversed.id,
  });
  const december = await issue(form("2040-12-31", 400));
  await issue(form("2041-01-01", 900));

  const result = await read();
  expect(result.years).toEqual([
    {
      period: "2036",
      invoicedHalere: "500",
      receivedHalere: "500",
      invoiceCount: 1,
      paymentCount: 1,
    },
    { period: "2037", invoicedHalere: "0", receivedHalere: "0", invoiceCount: 0, paymentCount: 0 },
    { period: "2038", invoicedHalere: "0", receivedHalere: "0", invoiceCount: 0, paymentCount: 0 },
    {
      period: "2039",
      invoicedHalere: "700",
      receivedHalere: "200",
      invoiceCount: 1,
      paymentCount: 1,
    },
    {
      period: "2040",
      invoicedHalere: "800",
      receivedHalere: "500",
      invoiceCount: 1,
      paymentCount: 3,
    },
  ]);
  expect(result.months[0]).toMatchObject({ receivedHalere: "400", paymentCount: 2 });
  expect(result.months[5]).toMatchObject({
    invoicedHalere: "800",
    receivedHalere: "0",
    paymentCount: 0,
  });
  expect(result.months[6]).toMatchObject({ receivedHalere: "100", paymentCount: 1 });
  expect(result.months[11]).toMatchObject({ invoicedHalere: "0", invoiceCount: 0 });
  expect(result.topCustomers).toMatchObject([{ count: 1, amountHalere: "800" }]);
  expect(result.outstanding).toEqual({ count: 5, amountHalere: "3100" });
  expect(result.overdue).toEqual({ count: 3, amountHalere: "1800", oldestDueDate: "2035-09-10" });
  expect(result.due.map((row) => row.id)).toEqual([old.id, previous.id, current.id, december.id]);
  expect(result.due[1]).toMatchObject({
    grossHalere: 700,
    paidHalere: 600,
    outstandingHalere: 100,
  });
  expect(JSON.stringify(result)).not.toContain("Internal payment details");
});

it("reports credit notes and actual refunds in their respective periods", async () => {
  const { actor, organizationId, issue, form, pay, read } = await example();
  const original = await issue(form("2039-12-01", 1000));
  await pay(original, "2039-12-02", 900);
  const key = { organizationId, id: original.id, version: original.version };
  const credit = await execute(db, actor, issueCreditNote, {
    ...key,
    paymentVersion: 1,
    requestId: randomUUID(),
    issueDate: "2040-06-01",
    taxDate: "",
    reason: "Sleva",
    lines: [{ id: original.items[0].id, netHalere: 400 }],
  });
  const credited = await read();
  expect(credited.months[5]).toMatchObject({
    invoicedHalere: "-400",
    invoiceCount: 1,
    receivedHalere: "0",
    paymentCount: 0,
  });
  expect(credited.recent).toContainEqual(
    expect.objectContaining({ id: credit.id, grossHalere: -400, outstandingHalere: 0 })
  );
  expect(credited.inactiveCustomers[0].lastIssueDate).toBe(original.issueDate);
  expect(credited.topCustomers[0].amountHalere).toBe("-400");
  expect(credited.outstanding.amountHalere).toBe("0");
  expect(credited.due).toEqual([]);
  expect(credited.overpayments).toEqual({
    count: 1,
    amountHalere: "300",
    items: [
      { id: original.id, number: original.number, customerName: "Pekárna", overpaidHalere: 300 },
    ],
  });
  await execute(db, actor, recordInvoicePayment, {
    ...key,
    paymentVersion: 2,
    requestId: randomUUID(),
    refund: true,
    amountHalere: 300,
    paidOn: "2040-07-01",
    method: "bank",
  });
  const refunded = await read();
  expect(refunded.months[6]).toMatchObject({ receivedHalere: "-300", paymentCount: 1 });
  expect(refunded.years[4]).toMatchObject({ invoicedHalere: "-400", receivedHalere: "-300" });
  expect(refunded.outstanding.amountHalere).toBe("0");
  expect(refunded.overpayments).toBeUndefined();
});

it("uses corrected issue dates and totals without offsetting debts with overpayments", async () => {
  const { actor, organizationId, issue, form, read, pay } = await example();
  const first = await issue(form("2040-01-01", 100));
  const overpaid = await issue(form("2040-04-20", 800));
  await pay(overpaid, "2040-04-21", 600);
  const partial = await issue(form("2040-04-25", 400));
  await pay(partial, "2040-05-01", 125);
  const today = await issue(form("2040-05-01", 150, undefined, "2040-07-01"));
  const free = await issue(form("2040-07-01", 0));
  const paid = await issue(form("2040-03-01", 75));
  await pay(paid, "2040-06-01", 75);
  await execute(db, actor, correctInvoice, {
    organizationId,
    id: overpaid.id,
    version: overpaid.version,
    paymentVersion: 1,
    requestId: randomUUID(),
    invoice: form("2039-12-01", 300),
  });
  const result = await read();
  expect(result.recent.map((row) => row.id)).toEqual([
    free.id,
    today.id,
    partial.id,
    paid.id,
    first.id,
  ]);
  expect(result.overpayments?.items).toMatchObject([{ id: overpaid.id, overpaidHalere: 300 }]);
  expect(result.years[3]).toMatchObject({ invoicedHalere: "300", invoiceCount: 1 });
  expect(result.years[4]).toMatchObject({
    invoicedHalere: "725",
    invoiceCount: 5,
    receivedHalere: "800",
  });
  expect(result.outstanding).toEqual({ count: 3, amountHalere: "525" });
  expect(result.overdue).toEqual({ count: 2, amountHalere: "375", oldestDueDate: first.dueDate });
  expect(result.due.map((row) => row.id)).toEqual([first.id, partial.id, today.id]);

  // An older document can be entered later during migration.
  await execute(db, actor, correctInvoice, {
    organizationId,
    id: paid.id,
    version: paid.version,
    paymentVersion: 1,
    requestId: randomUUID(),
    invoice: form("2039-10-01", 50),
  });
  const corrected = await read();
  expect(corrected.overpayments?.items.map((item) => item.id)).toEqual([paid.id, overpaid.id]);
  expect(corrected.recent[4]).toEqual({
    id: overpaid.id,
    number: overpaid.number,
    customerName: "Pekárna",
    issueDate: "2039-12-01",
    dueDate: "2039-12-01",
    grossHalere: 300,
    paidHalere: 600,
    outstandingHalere: 0,
  });
});

it("ranks distinct customers numerically and uses the latest billed snapshot after directory changes", async () => {
  const { actor, organizationId, customer, create, issue, form, read } = await example();
  await issue(form("2040-01-02", 40));
  const { archived: _, ...edit } = customer;
  const renamed = await execute(db, actor, updateCustomer, { ...edit, name: "Pekárna II" });
  await issue(form("2040-01-03", 60, renamed));
  await execute(db, actor, updateCustomer, {
    ...edit,
    version: renamed.version,
    name: "Directory only",
  });
  const archived = await create("Archiv");
  await issue(form("2040-01-01", 90, archived));
  await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: archived.id,
    version: archived.version,
    archived: true,
  });
  const clients = [];
  for (const [index, amount] of [80, 70, 60, 50, 40].entries()) {
    const client = await create("Klient " + index);
    clients.push(client);
    await issue(form("2040-02-0" + (index + 1), amount, client));
  }
  const result = await read();
  expect(result.customerCount).toBe(7);
  expect(result.outstanding.count).toBe(8);
  expect(result.due.map((row) => row.customerName)).toEqual([
    archived.name,
    customer.name,
    renamed.name,
    clients[0].name,
  ]);
  expect(result.topCustomers.map((row) => row.amountHalere)).toEqual([
    "100",
    "90",
    "80",
    "70",
    "60",
  ]);
  expect(result.topCustomers[0]).toEqual({
    id: customer.id,
    name: renamed.name,
    amountHalere: "100",
    count: 2,
  });
  expect(result.topCustomers[1].id).toBe(archived.id);
  expect(result.inactiveCustomers.map((row) => row.id)).toEqual([
    customer.id,
    ...clients.slice(0, 3).map((client) => client.id),
  ]);
  expect(result.inactiveCustomers[0]).toEqual({
    id: customer.id,
    name: renamed.name,
    lastIssueDate: "2040-01-03",
  });
});

it("treats a customer as inactive only after more than 60 days since the last issue", async () => {
  const { issue, form, read, create, customer } = await example();
  const recentlyBilled = await create("At the boundary");
  await create("Never billed");
  await issue(form("2040-05-01", 1));
  await issue(form("2038-12-01", 1, recentlyBilled));
  await issue(form("2040-05-02", 1, recentlyBilled));
  expect((await read()).inactiveCustomers).toEqual([
    { id: customer.id, name: customer.name, lastIssueDate: "2040-05-01" },
  ]);
});

it("keeps exact decimal totals above the safe integer range", async () => {
  const { issue, form, read, pay } = await example();
  const large = await issue(form("2040-01-01", Number.MAX_SAFE_INTEGER));
  const small = await issue(form("2040-01-02", 2));
  const total = "9007199254740993";
  const open = await read();
  expect(open.due[0].outstandingHalere).toBe(Number.MAX_SAFE_INTEGER);
  expect(open.outstanding.amountHalere).toBe(total);
  expect(open.overdue.amountHalere).toBe(total);
  expect(open.topCustomers[0].amountHalere).toBe(total);
  await pay(large, "2040-06-01", Number.MAX_SAFE_INTEGER);
  await pay(small, "2040-06-02", 2);
  const settled = await read();
  expect(settled.recent.find((row) => row.id === large.id)?.paidHalere).toBe(
    Number.MAX_SAFE_INTEGER
  );
  expect(settled.months[0].invoicedHalere).toBe(total);
  expect(settled.months[5].receivedHalere).toBe(total);
  expect(settled.years[4]).toMatchObject({ invoicedHalere: total, receivedHalere: total });
  expect(settled.outstanding).toEqual({ count: 0, amountHalere: "0" });
});

it("isolates both sides of payment joins when the same invoice ID exists in two profiles", async () => {
  const { issue, form, read, pay, setup, other } = await example();
  const local = await issue(form("2040-03-01", 500));
  await pay(local, "2040-03-03", 100);
  const before = await read();
  const second = await setup(other);
  const foreignBuyer = await second.create("Druhý profil");
  const foreign = await second.issue(second.form("2040-02-01", 800, foreignBuyer), local.id);
  await pay(foreign, "2040-04-01", 800);
  expect(await read()).toEqual(before);
  expect(before.months[2]).toMatchObject({ invoicedHalere: "500", receivedHalere: "100" });
  expect(before.due[0].outstandingHalere).toBe(400);
});

it("keeps historical imports in issue date order behind recent live invoices", async () => {
  const { actor, organizationId, form, issue, read } = await example();
  const recent = await issue(form("2040-07-01", 300));
  for (const year of [2021, 2025]) {
    await execute(db, actor, importInvoice, {
      organizationId,
      id: randomUUID(),
      requestId: randomUUID(),
      source: "archivace",
      externalId: String(year),
      number: year + "0021",
      invoice: form(year + "-11-18", 100),
    });
  }
  expect((await read()).recent.map((item) => item.number)).toEqual([
    recent.number,
    "20250021",
    "20210021",
  ]);
});

it("matches the five newest issued invoices across the overview and delegated dashboards", async () => {
  const profile = await example();
  const { actor, organizationId, issue, form } = profile;
  const day = "2026-12-22";
  const previous = await issue(form("2026-12-21", 100));
  // The clock stays fixed across these imports. Only their IDs break the tie.
  const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()].sort();
  for (const [index, id] of [first, second, third].entries()) {
    await execute(db, actor, importInvoice, {
      organizationId,
      id,
      requestId: randomUUID(),
      source: "archivace",
      externalId: String(index),
      number: "ARCH-" + index,
      invoice: form(day, 100),
    });
  }
  const latest = await issue(form(day, 200));
  await issue(form("2021-01-19", 100));
  // A later edit breaks the import tie but cannot outrank the later issuance.
  await execute(db, actor, correctInvoice, {
    organizationId,
    id: first,
    version: 1,
    paymentVersion: 0,
    requestId: randomUUID(),
    invoice: form(day, 150),
  });

  const list = await execute(db, actor, listInvoices, {
    organizationId,
    status: "issued",
    sort: "issueDate",
    direction: "desc",
    limit: 5,
  });
  const ids = list.items.map((row) => row.id);
  expect(ids).toEqual([latest.id, first, third, second, previous.id]);
  const { dashboard } = await execute(db, actor, readOverview, { organizationId, period: "month" });
  expect(dashboard.recent.map((row) => row.id)).toEqual(ids);
  const delegate = await delegateGrant(profile, ["dashboard:read"]);
  for (const reader of [
    delegate,
    { ...delegate, surface: "rest" as const },
    { ...actor, surface: "webmcp" as const },
  ]) {
    const result = await execute(db, reader, readDashboard, { organizationId });
    expect(result.recent).toEqual(dashboard.recent);
  }
});
