import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { invoice } from "@cinkbot/db";
import { createCustomer } from "../src/directory-operations.ts";
import { listInvoiceSummaries } from "../src/invoice-list-operations.ts";
import {
  exportInvoices,
  importInvoice,
  issueCreditNote,
  listInvoices,
  listInvoiceRows,
  prepareInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { recordInvoicePayment } from "../src/invoice-payment-operations.ts";
import { invoiceTagFilterName } from "../src/invoice-tag-names.ts";
import { copyCustomer, invoiceTagName, type InvoiceListInput } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { recurringSearch } from "../src/recurring.ts";
import { updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { searchWorkspace } from "../src/workspace-search.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

async function setup() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Školení"),
    ico: "01234567",
    street: "U Lesa 8",
    city: "Písek",
    postalCode: "397 01",
    email: "supplier@example.test",
    bankAccount: "1234570/0100",
  });
  const base = await execute(db, actor, prepareInvoice, { organizationId });
  const draft = await execute(db, actor, saveInvoiceDraft, {
    organizationId,
    id: randomUUID(),
    version: 0,
    requestId: randomUUID(),
    invoice: { ...base, customer: null, items: [], issueDate: "2020-01-01", dueDate: "2020-02-01" },
  });
  const customer = await execute(db, actor, createCustomer, { organizationId, name: "Adresář" });
  const snapshot = copyCustomer(organizationId, customer);
  async function add(
    number: string,
    {
      id = randomUUID(),
      name = customer.name,
      symbol,
      item = "Lekce",
      count = 1,
      price = 1000,
      issueDate = "2022-01-01",
      dueDate = "2099-01-01",
      tags = [],
    }: {
      id?: string;
      name?: string;
      symbol?: string;
      item?: string;
      count?: number;
      price?: number;
      issueDate?: string;
      dueDate?: string;
      tags?: string[];
    } = {}
  ) {
    return execute(db, actor, importInvoice, {
      organizationId,
      id,
      requestId: randomUUID(),
      source: "archivace",
      externalId: randomUUID(),
      number,
      variableSymbol: symbol,
      tags: tags.map((name) => ({ name })),
      invoice: {
        ...base,
        issueDate,
        dueDate,
        customer: { ...snapshot, fields: { ...snapshot.fields, name } },
        items: Array.from({ length: count }, () => ({
          id: randomUUID(),
          sourceId: null,
          sourceVersion: null,
          quantity: "1",
          vatRate: 0,
          name: item,
          description: "",
          unit: "ks",
          priceHalere: price,
        })),
      },
    });
  }
  const reader = await delegateGrant(profile, ["invoice:read"]);
  const list = (options: Omit<InvoiceListInput, "organizationId">) =>
    execute(db, reader, listInvoices, { organizationId, ...options });
  return { actor, reader, organizationId, customer, draft, add, list };
}

it("keeps web rows and public summaries in sync with full documents without exposing private details", async () => {
  const { actor, reader, organizationId, draft, customer, add } = await setup();
  const first = await add("FB10", {
    name: "Původní jméno",
    item: "Kurz",
    count: 100,
    tags: ["Školení"],
  });
  await add("FB11", { item: "Jiné" });
  for (const filter of [
    {},
    { customerId: customer.id, status: "unpaid", sort: "status", direction: "asc", limit: 1 },
    { customerId: customer.id, tag: "Školení", sort: "issueDate", direction: "desc" },
    { status: "draft" },
    { offset: 1, limit: 1 },
    { offset: 100 },
  ] as const) {
    const query = { organizationId, ...filter };
    const { items: full, ...summary } = await execute(db, actor, listInvoices, query);
    const { items: rows, ...compact } = await execute(db, actor, listInvoiceRows, query);
    const { items: summaries, ...page } = await execute(db, reader, listInvoiceSummaries, query);
    expect(compact).toEqual(summary);
    expect(page).toEqual(summary);
    expect(summaries.map((row) => row.id)).toEqual(full.map((row) => row.id));
    expect(rows.map((row) => row.id)).toEqual(full.map((row) => row.id));
    for (const [i, row] of rows.entries()) {
      const original = full[i];
      expect(row).toMatchObject({
        itemCount: original.items.length,
        firstItemName: original.items[0]?.name,
        totals: { grossHalere: original.totals.grossHalere },
        tags: original.tags,
        settlement: original.settlement,
        bankAccount: original.supplier.fields.bankAccount,
      });
      if (row.id === draft.id) expect(row.customer).toBeNull();
      if (row.id === first.id) expect(row.customer?.fields.name).toBe("Původní jméno");
      expect(row).not.toHaveProperty("items");
      expect(row).not.toHaveProperty("note");
      expect(row.supplier.fields).not.toHaveProperty("email");
      const brief = summaries[i];
      expect(brief).toMatchObject({
        version: original.version,
        status: original.status,
        number: original.number,
        issueDate: original.issueDate,
        dueDate: original.dueDate,
        totals: row.totals,
        tags: row.tags,
        settlement: row.settlement,
        itemCount: row.itemCount,
        firstItemName: row.firstItemName,
      });
      expect(brief.customer).toEqual(
        row.customer
          ? { sourceId: row.customer.sourceId, fields: { name: row.customer.fields.name } }
          : null
      );
      for (const field of ["organizationId", "bankAccount", "supplier", "items", "note"]) {
        expect(brief).not.toHaveProperty(field);
      }
    }
  }
});

it("requires both sorting parameters only for invoice lists", () => {
  const base = { organizationId: randomUUID(), search: "test" };
  for (const extra of [
    { sort: "amount" },
    { direction: "desc" },
    { sort: "note", direction: "desc" },
    { sort: "status", direction: "down" },
  ]) {
    expect(listInvoices.input.safeParse({ ...base, ...extra }).success).toBe(false);
  }
  const ordered = { ...base, sort: "amount", direction: "asc" };
  expect(listInvoices.input.safeParse(ordered).success).toBe(true);
  expect(recurringSearch.safeParse(ordered).success).toBe(false);
  expect(searchWorkspace.input.safeParse(ordered).success).toBe(false);
  const range = { from: "2020-01-01", to: "2025-01-01" };
  expect(exportInvoices.input.safeParse({ ...base, ...range }).success).toBe(true);
  expect(exportInvoices.input.safeParse({ ...ordered, ...range }).success).toBe(false);
});

it("sorts before pagination using visible historical values, with blanks last in either direction", async () => {
  const { organizationId, customer, draft: d, add, list } = await setup();
  const a = await add("FB10", {
    symbol: "000010",
    name: "Český les",
    item: "Dům",
    count: 2,
    price: 3000,
    issueDate: "2023-01-15",
    dueDate: "2025-01-01",
    tags: ["Čeká"],
  });
  const b = await add("fb2", {
    symbol: "2",
    name: "dvorek",
    item: "Éra",
    dueDate: "2022-01-15",
    tags: ["dům"],
  });
  const c = await add("A1", {
    name: "Ábel",
    item: "Čas",
    count: 3,
    issueDate: "2024-01-01",
    dueDate: "2024-01-15",
    tags: ["Čeká", "Židle"],
  });
  const saved = [a, c, b, d];
  for (const [index, row] of saved.entries()) {
    await db
      .update(invoice)
      .set({ updatedAt: new Date(2025, 0, index + 1) })
      .where(eq(invoice.id, row.id));
  }
  const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);
  const normal = await list({});
  expect(ids(normal.items)).toEqual(ids(saved.toReversed()));
  const orders = {
    number: [[c, b, a], [d]],
    symbol: [
      [b, a],
      [d, c],
    ],
    customer: [[c, a, b], [d]],
    description: [[c, a, b], [d]],
    issueDate: [[b, a, c], [d]],
    dueDate: [[b, c, a], [d]],
    amount: [[d, b, c, a], []],
    saved: [saved, []],
    itemCount: [[d, b, a, c], []],
    tags: [[a, c, b], [d]],
  };
  for (const sort of Object.keys(orders) as (keyof typeof orders)[]) {
    const [values, missing] = orders[sort];
    for (const direction of ["asc", "desc"] as const) {
      const result = await list({ sort, direction });
      const expected = direction === "asc" ? values : values.toReversed();
      expect(ids(result.items), sort + " " + direction).toEqual(ids([...expected, ...missing]));
      expect(result.issuedSummary).toEqual(normal.issuedSummary);
    }
  }
  const query = {
    sort: "description",
    direction: "asc",
    customerId: customer.id,
    tag: "čeká",
    source: "archivace",
    status: "issued",
    limit: 1,
  } as const;
  expect(await list(query)).toMatchObject({ total: 2, items: [{ id: c.id }] });
  expect(await list({ ...query, offset: 1 })).toMatchObject({ total: 2, items: [{ id: a.id }] });

  // Even identical sort keys and timestamps have a stable last tie-breaker.
  await db
    .update(invoice)
    .set({ updatedAt: new Date() })
    .where(eq(invoice.organizationId, organizationId));
  const order = ids([a, b, c]).sort().reverse();
  for (const [offset, id] of order.entries()) {
    expect(
      await list({ status: "issued", sort: "saved", direction: "desc", limit: 1, offset })
    ).toMatchObject({ total: 3, items: [{ id }] });
  }
});

it("keeps issue order across pages despite corrections and late historical imports", async () => {
  const { add, list, draft } = await setup();
  const first = await add("F1");
  const second = await add("F2");
  const historical = await add("F0", { issueDate: "2021-12-01" });
  await db
    .update(invoice)
    .set({ issuedAt: new Date("2022-01-01"), updatedAt: new Date("2099-01-01") })
    .where(eq(invoice.id, first.id));
  const query = { sort: "issueDate", direction: "desc", limit: 2 } as const;
  expect((await list(query)).items.map((row) => row.id)).toEqual([second.id, first.id]);
  expect((await list({ ...query, offset: 2 })).items.map((row) => row.id)).toEqual([
    historical.id,
    draft.id,
  ]);
});

it("keeps tagged pages and payment lookups inside one profile even when invoice IDs coincide", async () => {
  const { actor, organizationId, add, list } = await setup();
  const other = await setup();
  const tags = ["Dovoz"];
  const paid = await add("F1", { tags });
  const open = await add("F2", { tags });
  await add("F3");
  const foreign = await other.add("F4", { id: open.id, tags: ["Jiný profil"] });
  for (const [profile, row] of [
    [{ actor, organizationId }, paid],
    [other, foreign],
  ] as const) {
    await execute(db, profile.actor, recordInvoicePayment, {
      organizationId: profile.organizationId,
      id: row.id,
      version: row.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: 1000,
      paidOn: "2022-01-02",
      method: "bank",
    });
  }
  const query = { tag: "dovoz", sort: "number", direction: "desc" } as const;
  const full = await list({ ...query, limit: 100 });
  expect(full).toMatchObject({
    total: 2,
    items: [
      {
        id: open.id,
        tags: [{ name: "Dovoz" }],
        settlement: { status: "unpaid", paymentVersion: 0 },
      },
      { id: paid.id, settlement: { status: "paid", paymentVersion: 1 } },
    ],
  });
  expect(await list({ ...query, limit: 10 })).toEqual(full);
  expect(await list({ ...query, limit: 1, offset: 1 })).toEqual({
    ...full,
    items: [full.items[1]],
  });
  expect(await list({ ...query, limit: 1, offset: 2 })).toEqual({ ...full, items: [] });
  expect((await list({ ...query, status: "unpaid" })).items).toEqual([full.items[0]]);
  expect((await list({ ...query, status: "paid" })).items).toEqual([full.items[1]]);
});

it("orders by payment badges including overdue partials, return balances and cancellations", async () => {
  const { actor, organizationId, add, list, draft } = await setup();
  const paid = await add("P1");
  const overdue = await add("P2", { dueDate: "2022-01-15" });
  const cancelled = await add("P3");
  const unpaid = await add("P4");
  const partial = await add("P5");
  const refund = await add("P6");
  for (const row of [paid, overdue, partial, refund]) {
    await execute(db, actor, recordInvoicePayment, {
      organizationId,
      id: row.id,
      version: row.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: row === overdue || row === partial ? 200 : 1000,
      paidOn: "2022-01-02",
      method: "bank",
    });
  }
  async function cancel(row: typeof paid, paymentVersion: number) {
    return execute(db, actor, issueCreditNote, {
      organizationId,
      id: row.id,
      version: row.version,
      paymentVersion,
      requestId: randomUUID(),
      issueDate: "2022-04-04",
      taxDate: "",
      reason: "Vrácení zboží",
      lines: [{ id: row.items[0].id, netHalere: 1000 }],
    });
  }
  const notes = [await cancel(cancelled, 0), await cancel(refund, 1)];
  const ascending = await list({ sort: "status", direction: "asc" });
  expect(ascending.items.map(({ id }) => id)).toEqual([
    overdue.id,
    unpaid.id,
    partial.id,
    refund.id,
    paid.id,
    cancelled.id,
    ...ascending.items.filter((row) => row.credit).map((row) => row.id),
    draft.id,
  ]);
  const descending = await list({ sort: "status", direction: "desc", status: "issued" });
  expect(descending.items.slice(2).map(({ id }) => id)).toEqual([
    cancelled.id,
    paid.id,
    refund.id,
    partial.id,
    unpaid.id,
    overdue.id,
  ]);
  const first = await list({ sort: "amount", direction: "asc", limit: 2 });
  expect(first.items.map(({ id }) => id).sort()).toEqual(notes.map(({ id }) => id).sort());
  const last = await list({ sort: "dueDate", direction: "desc", status: "issued", offset: 6 });
  expect(last.items.map(({ id }) => id).sort()).toEqual(notes.map(({ id }) => id).sort());
});

it("normalizes the lightweight tag URL filter like the invoice schema", () => {
  for (const value of [
    null,
    "",
    "  ",
    " Dovoz ",
    "pla\u0301n",
    "a".repeat(40),
    "ž".repeat(41),
    "skryté\x7fznaky",
    "a\u0000b",
    "řádek\ndalší",
  ]) {
    expect(invoiceTagFilterName(value)).toEqual(invoiceTagName.safeParse(value).data);
  }
});
