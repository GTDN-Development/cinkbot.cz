import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readCustomerBilling } from "../src/customer-billing-operations.ts";
import {
  createCustomer,
  setCustomerArchived,
  updateCustomer,
} from "../src/directory-operations.ts";
import {
  correctInvoice,
  issueCreditNote,
  issueInvoice,
  listInvoices,
  prepareInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { recordInvoicePayment, reverseInvoicePayment } from "../src/invoice-payment-operations.ts";
import { copyCustomer, type Invoice, type InvoiceInput } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

// The new year has begun in Prague, but not yet in UTC.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2040-12-31T23:30:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

async function example() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const setup = async (id: string) => {
    await execute(db, actor, updateSupplierSettings, {
      ...defaultSupplierSettings(id, "Studio"),
      ico: "01234567",
      street: "U Lesa 8",
      city: "Písek",
      postalCode: "397 01",
    });
    const create = () =>
      execute(db, actor, createCustomer, {
        organizationId: id,
        name: "Pekárna",
        note: "Private contact note",
      });
    const customer = await create();
    const base = await execute(db, actor, prepareInvoice, { organizationId: id });
    function write(gross: number, patch: Partial<InvoiceInput> = {}) {
      return {
        organizationId: id,
        id: randomUUID(),
        version: 0,
        requestId: randomUUID(),
        invoice: {
          ...base,
          paymentMethod: "cash" as const,
          customer: copyCustomer(id, customer),
          issueDate: "2040-12-01",
          dueDate: "2040-12-15",
          items: [
            {
              id: randomUUID(),
              sourceId: null,
              sourceVersion: null,
              quantity: String(gross || 1),
              vatRate: 0,
              name: "Návrh",
              description: "",
              unit: "ks",
              priceHalere: gross ? 1 : 0,
            },
          ],
          ...patch,
        },
      };
    }
    const issue = (gross: number, patch?: Partial<InvoiceInput>) =>
      execute(db, actor, issueInvoice, write(gross, patch));
    const key = { organizationId: id, customerId: customer.id };
    const read = (year?: number) => execute(db, actor, readCustomerBilling, { ...key, year });
    return { customer, key, read, create, write, issue };
  };
  function pay(
    { organizationId, id, version }: Invoice,
    amountHalere: number,
    paidOn: string,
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
      note: "Private payment note",
    });
  }
  return { ...profile, ...(await setup(organizationId)), pay, setup };
}

it("returns a full empty calendar for a first-time customer and excludes drafts from billing", async () => {
  const { actor, organizationId, write, read, key } = await example();
  await execute(db, actor, saveInvoiceDraft, write(100));
  const result = await read();
  expect(result).toEqual({
    year: 2041,
    years: [2041],
    months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, count: 0, grossHalere: "0" })),
    issued: { count: 0, grossHalere: "0" },
    outstanding: { count: 0, amountHalere: "0" },
    overdue: { count: 0, amountHalere: "0" },
    paymentTiming: { count: 0, averageDays: null },
  });
  const reader = await execute(db, actor, readCustomerBilling, {
    organizationId,
    customerId: randomUUID(),
  });
  expect(reader).toEqual(result);
  expect(await execute(db, actor, listInvoices, key)).toMatchObject({ total: 1, draftCount: 1 });
});

it("filters counts and records by identity after renaming or archiving a contact with a namesake", async () => {
  const { actor, organizationId, customer, issue, read, create, key, pay } = await example();
  const namesake = await create();
  await issue(750, { customer: copyCustomer(organizationId, namesake) });
  const first = await issue(500);
  await pay(first, 500, "2040-12-14");
  const { archived: _, ...fields } = customer;
  const renamed = await execute(db, actor, updateCustomer, { ...fields, name: "Mlýn" });
  await issue(200, {
    customer: copyCustomer(organizationId, renamed),
    issueDate: "2041-01-01",
    dueDate: "2041-01-01",
  });
  await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: customer.id,
    version: renamed.version,
    archived: true,
  });

  const previous = await read(2040);
  expect(previous.years).toEqual([2040, 2041]);
  expect(previous.issued).toEqual({ count: 1, grossHalere: "500" });
  expect(previous.months[11]).toEqual({ month: 12, count: 1, grossHalere: "500" });
  expect(previous.paymentTiming).toEqual({ count: 1, averageDays: -1 });
  expect(previous.outstanding).toEqual({ count: 1, amountHalere: "200" });
  expect(previous.overdue.count).toBe(0);
  expect((await read()).months[0]).toEqual({ month: 1, count: 1, grossHalere: "200" });
  const list = await execute(db, actor, listInvoices, { ...key, status: "paid" });
  expect(list).toMatchObject({
    total: 1,
    issuedCount: 2,
    paidCount: 1,
    unpaidCount: 1,
    overdueCount: 0,
    items: [{ id: first.id, customer: { fields: { name: "Pekárna" } } }],
  });
  expect((await execute(db, actor, listInvoices, { ...key, search: "pekarna" })).total).toBe(1);
});

it("uses the first date of full payment, recomputes after corrections and ignores reversals, zero and open balances", async () => {
  const { actor, organizationId, issue, read, write, pay } = await example();
  await issue(0);
  const partial = await issue(250);
  const reversed = await pay(partial, 200, "2040-12-03");
  await pay(partial, 50, "2040-12-17", 1);
  await execute(db, actor, reverseInvoicePayment, {
    organizationId,
    id: partial.id,
    version: partial.version,
    paymentVersion: 2,
    paymentId: reversed.id,
    requestId: randomUUID(),
  });
  const split = await issue(800);
  await pay(split, 300, "2040-12-20");
  await pay(split, 500, "2040-12-12", 1);
  expect((await read()).paymentTiming).toEqual({ count: 1, averageDays: 5 });

  // Moving the current revision to 2039 leaves an overpayment. The first
  // installment now covers the invoice three days before its due date.
  const reduced = await execute(db, actor, correctInvoice, {
    ...write(400, { issueDate: "2039-10-12" }),
    id: split.id,
    version: split.version,
  });
  const result = await read(2040);
  expect(result.years).toEqual([2039, 2040, 2041]);
  expect(result.issued).toEqual({ count: 2, grossHalere: "250" });
  expect((await read(2039)).issued).toEqual({ count: 1, grossHalere: "400" });
  expect(result.paymentTiming).toEqual({ count: 1, averageDays: -3 });
  expect(result.outstanding).toEqual({ count: 1, amountHalere: "200" });
  expect(result.overdue).toEqual(result.outstanding);
  const late = await issue(100);
  await pay(late, 100, "2040-12-25");
  expect((await read()).paymentTiming).toEqual({ count: 2, averageDays: 4 });

  // The earlier peak of 800 no longer settles a corrected total of 650.
  await execute(db, actor, recordInvoicePayment, {
    organizationId,
    id: split.id,
    version: reduced.version,
    requestId: randomUUID(),
    paymentVersion: 2,
    amountHalere: 400,
    refund: true,
    paidOn: "2040-12-26",
    method: "bank",
  });
  await execute(db, actor, correctInvoice, {
    ...write(650),
    id: split.id,
    version: reduced.version,
  });
  const updated = await read();
  expect(updated.outstanding).toEqual({ count: 2, amountHalere: "450" });
  expect(updated.paymentTiming).toEqual({ count: 1, averageDays: 10 });
});

it("counts credit notes by issue year without counting them as payments", async () => {
  const { actor, organizationId, issue, pay, read } = await example();
  const original = await issue(1000);
  await pay(original, 400, "2040-12-14");
  const credit = (netHalere: number, paymentVersion: number) =>
    execute(db, actor, issueCreditNote, {
      organizationId,
      id: original.id,
      version: original.version,
      paymentVersion,
      requestId: randomUUID(),
      issueDate: "2041-01-01",
      taxDate: "",
      reason: "Vrácené zboží",
      lines: [{ id: original.items[0].id, netHalere }],
    });
  await credit(200, 1);
  expect((await read(2040)).issued).toEqual({ count: 1, grossHalere: "1000" });
  const partial = await read();
  expect(partial.months[0]).toEqual({ month: 1, count: 1, grossHalere: "-200" });
  expect(partial.outstanding).toEqual({ count: 1, amountHalere: "400" });
  expect(partial.overdue).toEqual(partial.outstanding);
  expect(partial.paymentTiming).toEqual({ count: 0, averageDays: null });
  await pay(original, 400, "2040-12-17", 2);
  expect((await read()).paymentTiming).toEqual({ count: 1, averageDays: 2 });
  await credit(800, 3);
  const full = await read();
  expect(full.issued).toEqual({ count: 2, grossHalere: "-1000" });
  expect(full.outstanding).toEqual({ count: 0, amountHalere: "0" });
  expect(full.paymentTiming).toEqual({ count: 0, averageDays: null });
});

it("keeps month, year and outstanding amounts exact above the safe integer range", async () => {
  const { issue, read } = await example();
  await issue(Number.MAX_SAFE_INTEGER);
  await issue(2);
  const result = await read(2040);
  const expected = "9007199254740993";
  expect(result.issued.grossHalere).toBe(expected);
  expect(result.months[11].grossHalere).toBe(expected);
  expect(result.outstanding.amountHalere).toBe(expected);
});

it("scopes both sides of payment joins to the profile and requires invoice access only", async () => {
  const profile = await example();
  const { actor, other, setup, key, issue, pay, read } = profile;
  const local = await issue(900);
  await pay(local, 100, "2040-12-02");
  const foreign = await setup(other);
  const issued = await execute(db, actor, issueInvoice, { ...foreign.write(900), id: local.id });
  await pay(issued, 900, "2040-12-03");
  expect((await foreign.read()).paymentTiming).toEqual({ count: 1, averageDays: -12 });
  const result = await read();
  expect(result.outstanding).toEqual({ count: 1, amountHalere: "800" });
  expect(result.paymentTiming).toEqual({ count: 0, averageDays: null });
  const reader = await delegateGrant(profile, ["invoice:read"]);
  const directory = await delegateGrant(profile, ["directory:read"]);
  expect(await execute(db, reader, readCustomerBilling, key)).toEqual(result);
  expect(JSON.stringify(result)).not.toContain("Private");
  await expect(execute(db, directory, readCustomerBilling, key)).rejects.toMatchObject({
    code: "access_denied",
  });
  await expect(execute(db, reader, readCustomerBilling, foreign.key)).rejects.toMatchObject({
    code: "access_denied",
  });
  const wrong = { ...key, customerId: foreign.key.customerId };
  expect((await execute(db, reader, listInvoices, wrong)).total).toBe(0);
  expect((await execute(db, reader, readCustomerBilling, wrong)).outstanding.count).toBe(0);
});
