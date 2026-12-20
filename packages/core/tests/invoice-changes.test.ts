import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  calculateDraftTotals,
  copySupplier,
  invoiceChanges,
  type Invoice,
  type InvoiceLine,
} from "../src/invoice.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";

const organizationId = randomUUID();
const settings = defaultSupplierSettings(organizationId, "Studio");
const timestamp = "2026-03-01T10:00:00.000Z";
const supplier = copySupplier(organizationId, { ...settings, bankAccount: "123456/0100" });
const customer = {
  kind: "customer" as const,
  organizationId,
  sourceId: randomUUID(),
  sourceVersion: 1,
  fields: {
    name: "Dílna",
    ico: "",
    dic: "",
    street: "",
    city: "",
    postalCode: "",
    email: "",
    phone: "",
  },
};

function line(name: string): InvoiceLine {
  return {
    id: randomUUID(),
    name,
    quantity: "1.5",
    unit: "h",
    priceHalere: 70_000,
    vatRate: 0,
    sourceId: null,
    sourceVersion: null,
    description: "",
  };
}

const invoice: Invoice = {
  organizationId,
  supplier,
  customer,
  id: randomUUID(),
  version: 1,
  number: "2026-001",
  variableSymbol: "2026001",
  status: "issued",
  createdAt: timestamp,
  updatedAt: timestamp,
  issuedAt: timestamp,
  issueDate: "2026-03-01",
  dueDate: "2026-03-15",
  taxDate: "",
  paymentMethod: "bank",
  bankAccountOverride: null,
  orderNumber: "",
  note: "",
  items: [line("Návrh"), line("Sazba"), line("Korektura")],
  totals: { netHalere: 315_000, vatHalere: 0, grossHalere: 315_000 },
};

function changeItems(...items: InvoiceLine[]) {
  return invoiceChanges(invoice, { ...invoice, items, totals: calculateDraftTotals(items) });
}

it("compares line IDs without reporting every line after an insertion or deletion", () => {
  const [first, second, third] = invoice.items;
  const inserted = line("Tisk");
  const changes = changeItems(inserted, first, { ...second, priceHalere: 55_000 }, third);
  expect(changes).toContainEqual({
    field: "items.3.priceHalere",
    itemName: "Sazba",
    before: "70000",
    after: "55000",
  });
  expect(changes.some(({ field }) => field.endsWith(".position"))).toBe(false);
  const replacement = changeItems(first, inserted, third);
  expect(replacement).toContainEqual({
    field: "items.2.name",
    itemName: "Tisk",
    before: "",
    after: "Tisk",
  });
  expect(replacement).toContainEqual({
    field: "removedItems.2.name",
    itemName: "Sazba",
    before: "Sazba",
    after: "",
  });
  expect(new Set(replacement.map(({ field }) => field)).size).toBe(replacement.length);
});

it("shows actual position changes when the user rearranges the same lines", () => {
  const [first, second, third] = invoice.items;
  expect(changeItems(second, first, third)).toEqual([
    { field: "items.1.position", itemName: "Sazba", before: "2", after: "1" },
    { field: "items.2.position", itemName: "Návrh", before: "1", after: "2" },
  ]);
});

it("ignores metadata and the decimal separator when the rendered values match", () => {
  expect(
    invoiceChanges(invoice, {
      ...invoice,
      version: 2,
      updatedAt: "2026-03-02T10:00:00.000Z",
      supplier: { ...supplier, sourceVersion: 2 },
      customer: { ...customer, sourceVersion: 2 },
      items: invoice.items.map((item) => ({ ...item, quantity: "1,5" })),
    })
  ).toEqual([]);
});

it("distinguishes changing the effective account from switching to a fixed account", () => {
  const account = supplier.fields.bankAccount;
  expect(invoiceChanges(invoice, { ...invoice, bankAccountOverride: "987654/0100" })).toEqual([
    { field: "bankAccount", before: account, after: "987654/0100" },
  ]);
  expect(invoiceChanges(invoice, { ...invoice, bankAccountOverride: account })).toEqual([
    { field: "bankAccountOverride", before: "", after: account },
  ]);
});
