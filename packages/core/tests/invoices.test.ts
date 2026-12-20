import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { invoice as invoices, member, supplierSettings } from "@cinkbot/db";
import {
  createCatalogItem,
  createCustomer,
  listCustomers,
  setCatalogItemArchived,
  setCustomerArchived,
  updateCustomer,
} from "../src/directory-operations.ts";
import {
  deleteInvoiceDraft,
  issueInvoice,
  listInvoiceBankAccounts,
  listInvoices,
  prepareInvoice,
  previewInvoice,
  readInvoice,
  readInvoiceSources,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import {
  applyRefresh,
  copyCatalogItem,
  copyCustomer,
  copySupplier,
  invoiceBankAccount,
  invoiceInput,
  invoiceIssues,
  previewRefresh,
  type InvoiceInput,
} from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { defaultAppearance, defaultSupplierSettings } from "../src/supplier.ts";
import { readSupplierSettings, updateSupplierSettings } from "../src/supplier-operations.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const conflict = { code: "conflict" };
const invalid = { code: "invalid_input" };
const missing = { code: "not_found" };
const denied = { code: "access_denied" };

function write(invoice: InvoiceInput, id: string = randomUUID(), version = 0) {
  return { organizationId: invoice.organizationId, id, version, requestId: randomUUID(), invoice };
}

async function example() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const settings = await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Školení"),
    ico: "01234567",
    street: "U Lesa 8",
    city: "Písek",
    postalCode: "397 01",
    bankAccount: "1234567/0100",
    nextNumber: 7,
    emailTemplate: "Private template",
  });
  const customer = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Pekárna",
    city: "Plzeň",
    street: "Lesní 7",
    note: "Private note",
  });
  const item = await execute(db, actor, createCatalogItem, {
    organizationId,
    name: "Přednáška",
    unit: "osoba",
    priceHalere: 70_000,
  });
  const base = await execute(db, actor, prepareInvoice, { organizationId });
  const invoice = {
    ...base,
    customer: copyCustomer(organizationId, customer),
    items: [
      {
        id: randomUUID(),
        sourceId: item.id,
        sourceVersion: item.version,
        quantity: "18",
        vatRate: 0,
        name: item.name,
        description: item.description,
        unit: item.unit,
        priceHalere: item.priceHalere,
      },
    ],
  };
  return { ...profile, invoice, customer, item, settings, base };
}

it("previews unsaved edits, leaves incomplete drafts unnumbered and cannot recreate a deleted draft on retry", async () => {
  const { actor, organizationId, invoice, base } = await example();
  const request = write({ ...base, dueDate: "" });
  const { id } = request;
  const key = { organizationId, id };
  const preview = await execute(db, actor, previewInvoice, { ...key, invoice, version: 0 });
  expect(preview.totals).toEqual({ netHalere: 1_260_000, vatHalere: 0, grossHalere: 1_260_000 });
  expect((await execute(db, actor, listInvoices, { organizationId })).total).toBe(0);
  await expect(execute(db, actor, issueInvoice, request)).rejects.toMatchObject(invalid);
  const draft = await execute(db, actor, saveInvoiceDraft, request);
  expect(draft).toMatchObject({
    status: "draft",
    version: 1,
    dueDate: "",
    number: null,
    issuedAt: null,
    customer: null,
    items: [],
  });
  expect(await execute(db, actor, saveInvoiceDraft, request)).toEqual(draft);
  expect(await execute(db, actor, previewInvoice, { ...key, invoice, version: 1 })).toEqual(
    preview
  );
  expect((await execute(db, actor, readInvoice, key)).invoice).toEqual(draft);
  expect((await execute(db, actor, readSupplierSettings, { organizationId })).nextNumber).toBe(7);
  await expect(
    execute(db, actor, deleteInvoiceDraft, { ...key, version: 2 })
  ).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, deleteInvoiceDraft, { ...key, version: 1 })).toEqual({ id });
  await expect(execute(db, actor, readInvoice, key)).rejects.toMatchObject(missing);
  await expect(execute(db, actor, saveInvoiceDraft, request)).rejects.toMatchObject(conflict);
  await expect(execute(db, actor, saveInvoiceDraft, write(invoice, id))).rejects.toMatchObject(
    conflict
  );
});

it("shares an agent draft with the editor, rejects stale writes and freezes the issued document", async () => {
  const profile = await example();
  const { actor, organizationId, invoice, settings } = profile;
  const agent = await delegateGrant(profile, ["invoice:read", "invoice:write"]);
  const request = write(invoice);
  const { id } = request;
  const key = { organizationId, id };
  const draft = await execute(db, agent, saveInvoiceDraft, request);
  expect(draft.totals.grossHalere).toBe(1_260_000);
  expect(draft.supplier.fields).not.toHaveProperty("emailTemplate");
  expect(draft.customer?.fields).not.toHaveProperty("note");
  const changed = write({ ...invoice, note: "Děkujeme." }, id, 1);
  await execute(db, actor, saveInvoiceDraft, changed);
  const stale = write(invoice, id, 1);
  await expect(execute(db, agent, saveInvoiceDraft, stale)).rejects.toMatchObject(conflict);
  await expect(execute(db, agent, issueInvoice, stale)).rejects.toMatchObject(conflict);
  const command = write(changed.invoice, id, 2);
  const [issued, retry] = await Promise.all([
    execute(db, agent, issueInvoice, command),
    execute(db, agent, issueInvoice, command),
  ]);
  const year = invoice.issueDate.slice(0, 4);
  expect(issued).toMatchObject({
    number: year + "-007",
    variableSymbol: year + "007",
    status: "issued",
    version: 3,
  });
  expect(retry).toEqual(issued);
  const bySymbol = await execute(db, actor, listInvoices, {
    organizationId,
    search: issued.variableSymbol,
  });
  expect(bySymbol.items).toEqual([issued]);
  await expect(execute(db, agent, issueInvoice, { ...command, invoice })).rejects.toMatchObject(
    conflict
  );
  await expect(
    execute(db, actor, deleteInvoiceDraft, { ...key, version: 3 })
  ).rejects.toMatchObject(conflict);
  await expect(execute(db, actor, saveInvoiceDraft, write(invoice, id, 3))).rejects.toMatchObject(
    conflict
  );
  await expect(execute(db, actor, issueInvoice, write(invoice, id, 3))).rejects.toMatchObject(
    conflict
  );
  await execute(db, actor, updateSupplierSettings, {
    ...settings,
    nextNumber: 8,
    bankAccount: "7654321/0100",
  });
  const detail = await execute(db, actor, readInvoice, key);
  expect(detail.invoice).toEqual(issued);
  expect(detail.events).toMatchObject([
    { type: "issued", actor: "Test · MCP" },
    { type: "updated", actor: "Test" },
    { type: "created", actor: "Test · MCP" },
  ]);
});

it("keeps the selected appearance on the invoice across edits, profile changes and retries", async () => {
  const profile = await example();
  const { actor, settings, organizationId, invoice } = profile;
  const agent = await delegateGrant(profile, ["invoice:read", "invoice:write"]);
  const appearance = { template: "bold-v1", color: "forest", qrPayment: false } as const;
  expect(invoice.appearance).toEqual(defaultAppearance);
  expect(invoice.supplier.fields).not.toHaveProperty("appearance");
  const updated = await execute(db, actor, updateSupplierSettings, { ...settings, appearance });
  const { appearance: _previous, ...oldSettings } = updated;
  const retained = await execute(db, actor, updateSupplierSettings, oldSettings);
  expect(retained.appearance).toEqual(appearance);
  expect((await execute(db, agent, prepareInvoice, { organizationId })).appearance).toEqual(
    appearance
  );

  // An old client has no appearance field. Resolve it from the profile only on creation.
  const { appearance: _original, ...legacy } = invoice;
  const create = write(legacy);
  const { id } = create;
  const key = { organizationId, id };
  const draft = await execute(db, agent, saveInvoiceDraft, create);
  expect(draft.appearance).toEqual(appearance);
  await execute(db, actor, updateSupplierSettings, { ...retained, appearance: defaultAppearance });
  expect(await execute(db, agent, saveInvoiceDraft, create)).toEqual(draft);
  const original = { ...key, invoice: legacy, version: 1 };
  const preview = await execute(db, agent, previewInvoice, original);
  expect(preview.invoice.appearance).toEqual(appearance);
  const override = { ...defaultAppearance, color: "navy" as const };
  const edited = { ...legacy, appearance: override };
  const changed = await execute(db, actor, previewInvoice, { ...original, invoice: edited });
  expect(changed.invoice.appearance).toEqual(override);
  expect((await execute(db, actor, readInvoice, key)).invoice).toEqual(draft);
  const saved = await execute(db, actor, saveInvoiceDraft, write(edited, id, 1));
  expect(saved.appearance).toEqual(override);
  const command = write(legacy, id, 2);
  const issued = await execute(db, agent, issueInvoice, command);
  expect(issued.appearance).toEqual(override);
  await expect(execute(db, agent, issueInvoice, { ...command, invoice })).rejects.toMatchObject(
    conflict
  );
  const current = await execute(db, actor, readSupplierSettings, { organizationId });
  await execute(db, actor, updateSupplierSettings, { ...current, appearance });
  expect((await execute(db, agent, listInvoices, { organizationId })).items).toEqual([issued]);
  expect((await execute(db, actor, readInvoice, key)).invoice).toEqual(issued);
});

it("keeps draft and issued logos when the profile logo changes or is removed", async () => {
  const { actor, organizationId, invoice } = await example();
  // Simulate a completed upload without needing an object store.
  const setProfileLogo = (logoId: string) =>
    db
      .update(supplierSettings)
      .set({
        appearance: { ...defaultAppearance, logoId },
        version: sql`${supplierSettings.version} + 1`,
      })
      .where(eq(supplierSettings.organizationId, organizationId));
  const first = "a".repeat(64);
  const second = "b".repeat(64);
  await setProfileLogo(first);
  const prepared = await execute(db, actor, prepareInvoice, { organizationId });
  expect(prepared.appearance?.logoId).toBe(first);
  const create = write({ ...invoice, appearance: prepared.appearance });
  const key = { organizationId, id: create.id };
  const draft = await execute(db, actor, saveInvoiceDraft, create);
  expect(draft.appearance?.logoId).toBe(first);

  await setProfileLogo(second);
  const latest = await execute(db, actor, prepareInvoice, { organizationId });
  expect(latest.appearance?.logoId).toBe(second);
  const preview = await execute(db, actor, previewInvoice, { ...key, version: 1, invoice });
  expect(preview.invoice.appearance?.logoId).toBe(first);
  const issued = await execute(db, actor, issueInvoice, write(create.invoice, key.id, 1));
  expect(issued.appearance?.logoId).toBe(first);
  const newer = await execute(db, actor, saveInvoiceDraft, write(invoice));
  expect(newer.appearance?.logoId).toBe(second);

  const settings = await execute(db, actor, readSupplierSettings, { organizationId });
  await execute(db, actor, updateSupplierSettings, { ...settings, logoChange: null });
  const blank = await execute(db, actor, prepareInvoice, { organizationId });
  expect(blank.appearance).toEqual(defaultAppearance);
  expect((await execute(db, actor, readInvoice, key)).invoice).toEqual(issued);
  const saved = await execute(db, actor, readInvoice, { organizationId, id: newer.id });
  expect(saved.invoice).toEqual(newer);
  const final = await execute(db, actor, issueInvoice, write(invoice, newer.id, 1));
  expect(final.appearance?.logoId).toBe(second);
});

it("rejects forged logo references in settings, previews, drafts and issued invoices", async () => {
  const { actor, settings, invoice } = await example();
  const appearance = { ...defaultAppearance, logoId: "c".repeat(64) };
  await expect(
    execute(db, actor, updateSupplierSettings, { ...settings, appearance })
  ).rejects.toMatchObject(invalid);
  const request = write({ ...invoice, appearance });
  const { requestId: _requestId, ...preview } = request;
  await expect(execute(db, actor, previewInvoice, preview)).rejects.toMatchObject(conflict);
  await expect(execute(db, actor, saveInvoiceDraft, request)).rejects.toMatchObject(conflict);
  await expect(execute(db, actor, issueInvoice, request)).rejects.toMatchObject(conflict);
});

it("keeps invoices issued before versioned templates on the original renderer", async () => {
  const { actor, organizationId, invoice } = await example();
  const { id } = await execute(db, actor, issueInvoice, write(invoice));
  await db
    .update(invoices)
    .set({ appearance: null })
    .where(eq(invoices.organizationId, organizationId));
  const detail = await execute(db, actor, readInvoice, { organizationId, id });
  expect(detail.invoice.appearance).toBeUndefined();
  const list = await execute(db, actor, listInvoices, { organizationId });
  expect(list.items).toEqual([detail.invoice]);
});

it("allocates a single number per successful issue and resets the series by invoice year", async () => {
  const { actor, organizationId, invoice, settings } = await example();
  const year = invoice.issueDate.slice(0, 4);
  const issue = (id?: string, version = 0) =>
    execute(db, actor, issueInvoice, write(invoice, id, version));
  const pair = await Promise.all([issue(), issue()]);
  expect(pair.map((i) => i.number).sort()).toEqual([year + "-007", year + "-008"]);
  const { id } = await execute(db, actor, saveInvoiceDraft, write(invoice));
  const attempts = await Promise.allSettled([issue(id, 1), issue(id, 1)]);
  expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
  expect(attempts.find((a) => a.status === "rejected")?.reason).toMatchObject(conflict);
  const past = await execute(
    db,
    actor,
    issueInvoice,
    write({ ...invoice, issueDate: "2001-01-01", dueDate: "2001-01-15" })
  );
  expect(past.number).toBe("2001-001");
  expect((await execute(db, actor, readSupplierSettings, { organizationId })).nextNumber).toBe(10);
  await expect(execute(db, actor, updateSupplierSettings, settings)).rejects.toMatchObject(
    conflict
  );
  await execute(db, actor, saveInvoiceDraft, write(invoice));
  const overdue = await execute(db, actor, listInvoices, {
    organizationId,
    search: "PEKARNA",
    status: "overdue",
  });
  expect(overdue).toEqual({
    total: 1,
    issuedCount: 4,
    overdueCount: 1,
    draftCount: 1,
    items: [past],
  });
  const results = await execute(db, actor, listInvoices, {
    organizationId,
    search: "12 600",
    status: "issued",
    limit: 2,
    offset: 3,
  });
  expect(results.total).toBe(4);
  expect(results.items).toHaveLength(1);
});

it("keeps historical copies across edits and archives and refreshes only selected fields", async () => {
  const { actor, organizationId, other, invoice, customer, item, settings } = await example();
  const { id } = await execute(db, actor, saveInvoiceDraft, write(invoice));
  const { archived: _, ...edit } = customer;
  const changed = await execute(db, actor, updateCustomer, {
    ...edit,
    city: "Praha",
    street: "Nová 9",
  });
  const supplier = await execute(db, actor, updateSupplierSettings, { ...settings, city: "Brno" });
  const latest = copyCustomer(organizationId, changed);
  const sources = (profile: string) =>
    execute(db, actor, readInvoiceSources, {
      organizationId: profile,
      customerId: customer.id,
      catalogIds: [item.id, item.id, randomUUID()],
    });
  expect(await sources(other)).toEqual({ customer: null, catalog: [] });
  expect(await sources(organizationId)).toEqual({
    customer: latest,
    catalog: [copyCatalogItem(organizationId, item)],
  });
  const diff = previewRefresh(invoice.customer, latest);
  const updated = {
    ...invoice,
    customer: applyRefresh(invoice.customer, latest, {
      ...diff,
      changes: diff.changes.filter((c) => c.field === "street"),
    }),
  };
  const draft = await execute(db, actor, saveInvoiceDraft, write(updated, id, 1));
  expect(draft.customer?.fields).toMatchObject({ city: "Plzeň", street: "Nová 9" });
  expect(draft.supplier.fields.city).toBe("Písek");
  await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: customer.id,
    version: 2,
    archived: true,
  });
  await execute(db, actor, setCatalogItemArchived, {
    organizationId,
    id: item.id,
    version: 1,
    archived: true,
  });
  expect(await sources(organizationId)).toEqual({ customer: null, catalog: [] });
  const refreshed = { ...updated, supplier: copySupplier(organizationId, supplier) };
  const issued = await execute(db, actor, issueInvoice, write(refreshed, id, 2));
  expect(issued.supplier.fields.city).toBe("Brno");
  expect(issued.customer).toEqual(draft.customer);
  expect(issued.items).toEqual(invoice.items);
  await expect(execute(db, actor, issueInvoice, write(refreshed))).rejects.toMatchObject(missing);
  await expect(
    execute(db, actor, saveInvoiceDraft, write({ ...refreshed, customer: null }))
  ).rejects.toMatchObject(missing);
});

it("calculates VAT from net line prices and freezes the chosen numbering and payment defaults", async () => {
  const { actor, organizationId, invoice, settings } = await example();
  await execute(db, actor, updateSupplierSettings, {
    ...settings,
    dic: "CZ01234567",
    vatStatus: "payer",
    bankAccount: "",
    variableSymbol: false,
    dueDays: 0,
    numberFormat: "custom",
    numberPrefix: "A/",
  });
  const prepared = await execute(db, actor, prepareInvoice, { organizationId });
  expect(prepared.dueDate).toBe(prepared.issueDate);
  expect(prepared.taxDate).toBe(prepared.issueDate);
  const input = {
    ...prepared,
    customer: invoice.customer,
    items: [{ ...invoice.items[0], priceHalere: 1001, quantity: "1,5", vatRate: 21 }],
  };
  await expect(execute(db, actor, issueInvoice, write(input))).rejects.toMatchObject(invalid);
  const cash = { ...input, paymentMethod: "cash" as const };
  await expect(
    execute(db, actor, issueInvoice, write({ ...cash, taxDate: "" }))
  ).rejects.toMatchObject(invalid);
  const issued = await execute(db, actor, issueInvoice, write(cash));
  expect(issued.number).toBe("A/" + input.issueDate.slice(0, 4) + "-007");
  expect(issued.variableSymbol).toBeNull();
  expect(issued.totals).toEqual({ netHalere: 1502, vatHalere: 315, grossHalere: 1817 });
});

it("rejects foreign profile IDs, tampered snapshots, and incorrect totals or references", async () => {
  const { actor, organizationId, other, invoice } = await example();
  const { id } = await execute(db, actor, saveInvoiceDraft, write(invoice));
  await expect(
    execute(db, actor, readInvoice, { organizationId: other, id })
  ).rejects.toMatchObject(missing);
  await expect(
    execute(db, actor, deleteInvoiceDraft, { organizationId: other, id, version: 1 })
  ).rejects.toMatchObject(missing);
  const foreign = await execute(db, actor, prepareInvoice, { organizationId: other });
  const save = (values: InvoiceInput) => execute(db, actor, saveInvoiceDraft, write(values));
  await expect(save({ ...invoice, supplier: foreign.supplier })).rejects.toMatchObject(invalid);
  await expect(
    save({ ...foreign, customer: { ...invoice.customer, organizationId: other } })
  ).rejects.toMatchObject(missing);
  await expect(save({ ...foreign, items: invoice.items })).rejects.toMatchObject(missing);
  const forged = structuredClone(invoice);
  forged.supplier.fields.bankAccount = "123456789/0300";
  await expect(execute(db, actor, issueInvoice, write(forged, id, 1))).rejects.toMatchObject(
    conflict
  );
  const item = invoice.items[0];
  for (const bad of [
    { quantity: "0" },
    { vatRate: 21 },
    { quantity: "1000000000000000" },
    { sourceVersion: null },
  ]) {
    expect(invoiceInput.safeParse({ ...invoice, items: [{ ...item, ...bad }] }).success).toBe(
      false
    );
  }
  expect(invoiceInput.safeParse({ ...invoice, items: [item, item] }).success).toBe(false);
  expect(invoiceInput.safeParse({ ...invoice, totals: { grossHalere: 0 } }).success).toBe(false);
  expect(invoiceIssues({ ...invoice, dueDate: "2000-01-01" })).toHaveLength(1);
});

it("requires explicit invoice scopes and rechecks the profile role", async () => {
  const profile = await example();
  const { actor, organizationId, invoice, memberId } = profile;
  const legacy = await delegateGrant(profile, ["directory:read", "directory:write"]);
  const writer = await delegateGrant(profile, ["invoice:write"]);
  const reader = await delegateGrant(profile, ["invoice:read"]);
  const req = write(invoice);
  await expect(execute(db, legacy, listInvoices, { organizationId })).rejects.toMatchObject(denied);
  await expect(execute(db, legacy, saveInvoiceDraft, req)).rejects.toMatchObject(denied);
  await expect(execute(db, writer, listCustomers, { organizationId })).rejects.toMatchObject(
    denied
  );
  await expect(execute(db, writer, listInvoices, { organizationId })).rejects.toMatchObject(denied);
  await expect(execute(db, reader, issueInvoice, req)).rejects.toMatchObject(denied);
  await db.update(member).set({ role: "clerk" }).where(eq(member.id, memberId));
  const draft = await execute(db, writer, saveInvoiceDraft, req);
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  const key = { organizationId, id: req.id };
  expect((await execute(db, reader, readInvoice, key)).invoice).toEqual(draft);
  await expect(execute(db, writer, issueInvoice, write(invoice, req.id, 1))).rejects.toMatchObject(
    denied
  );
  await expect(
    execute(db, actor, deleteInvoiceDraft, { ...key, version: 1 })
  ).rejects.toMatchObject(denied);
});

it("limits bank choices to saved accounts in the acting profile and excludes them from billing snapshots", async () => {
  const profile = await example();
  const { actor, organizationId, settings, invoice, other } = profile;
  const secondary = "12-34567/0300";
  const foreign = "7654321/0800";
  const writer = await delegateGrant(profile, ["invoice:write"]);
  const reader = await delegateGrant(profile, ["invoice:read"]);
  const key = { organizationId };
  await expect(execute(db, reader, listInvoiceBankAccounts, key)).rejects.toMatchObject(denied);
  expect(await execute(db, actor, listInvoiceBankAccounts, { organizationId: other })).toEqual({
    bankAccount: "",
    additionalBankAccounts: [],
  });
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(other, "Other profile"),
    additionalBankAccounts: [foreign],
  });
  await execute(db, actor, updateSupplierSettings, {
    ...settings,
    additionalBankAccounts: [secondary],
  });
  expect(await execute(db, writer, listInvoiceBankAccounts, key)).toEqual({
    bankAccount: settings.bankAccount,
    additionalBankAccounts: [secondary],
  });
  const defaults = await execute(db, writer, prepareInvoice, key);
  expect(defaults.supplier.fields).not.toHaveProperty("additionalBankAccounts");
  expect(invoiceBankAccount(defaults)).toBe(settings.bankAccount);
  const { bankAccountOverride: _, ...legacy } = invoice;
  const draft = await execute(db, writer, saveInvoiceDraft, write(legacy));
  expect(draft.bankAccountOverride).toBeNull();
  const bad = write({ ...invoice, bankAccountOverride: foreign }, draft.id, 1);
  const { requestId: _requestId, ...preview } = bad;
  await expect(execute(db, writer, previewInvoice, preview)).rejects.toMatchObject(conflict);
  await expect(execute(db, writer, saveInvoiceDraft, bad)).rejects.toMatchObject(conflict);
  await expect(execute(db, writer, issueInvoice, bad)).rejects.toMatchObject(conflict);
  for (const account of ["", "1234/42"]) {
    expect(invoiceInput.safeParse({ ...invoice, bankAccountOverride: account }).success).toBe(
      false
    );
  }
  const changed = await execute(
    db,
    writer,
    saveInvoiceDraft,
    write({ ...invoice, bankAccountOverride: secondary }, draft.id, 1)
  );
  expect(invoiceBankAccount(changed)).toBe(secondary);
  expect(changed.supplier.fields.bankAccount).toBe(settings.bankAccount);
  const primary = await execute(
    db,
    writer,
    issueInvoice,
    write({ ...invoice, bankAccountOverride: settings.bankAccount }, draft.id, 2)
  );
  expect(invoiceBankAccount(primary)).toBe(settings.bankAccount);
});

it("retains a saved override after removal and does not offer it for new invoices", async () => {
  const { actor, organizationId, settings, invoice } = await example();
  const account = "123456/0100";
  const updated = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    bankAccount: "",
    additionalBankAccounts: [account],
  });
  const transfer = {
    ...invoice,
    supplier: copySupplier(organizationId, updated),
    bankAccountOverride: account,
  };
  expect(invoiceIssues(transfer)).toEqual([]);
  expect(invoiceIssues({ ...transfer, bankAccountOverride: null })).toContain(
    "Doplňte bankovní účet dodavatele."
  );
  const { id } = await execute(db, actor, saveInvoiceDraft, write(transfer));
  await execute(db, actor, updateSupplierSettings, { ...updated, additionalBankAccounts: [] });
  await expect(execute(db, actor, issueInvoice, write(transfer))).rejects.toMatchObject(conflict);
  const preview = await execute(db, actor, previewInvoice, {
    organizationId,
    id,
    version: 1,
    invoice: transfer,
  });
  expect(invoiceBankAccount(preview.invoice)).toBe(account);
  const command = write({ ...transfer, note: "Saved transfer details" }, id, 1);
  const issued = await execute(db, actor, issueInvoice, command);
  expect(invoiceBankAccount(issued)).toBe(account);
  expect((await execute(db, actor, readInvoice, { organizationId, id })).invoice).toEqual(issued);
});
