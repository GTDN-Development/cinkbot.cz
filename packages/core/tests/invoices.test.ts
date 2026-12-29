import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import {
  invoice as invoices,
  invoiceChange,
  invoiceDelivery,
  operationEvent,
  member,
  supplierSettings,
} from "@cinkbot/db";
import {
  createCatalogItem,
  createCustomer,
  listCustomers,
  setCatalogItemArchived,
  setCustomerArchived,
  updateCustomer,
} from "../src/directory-operations.ts";
import {
  correctInvoice,
  correctInvoiceBilling,
  deleteInvoiceDraft,
  getIssuedRevision,
  importInvoice,
  issueCreditNote,
  issueInvoice,
  listInvoiceAccountChoices,
  listInvoiceBankAccounts,
  listInvoices,
  prepareInvoice,
  prepareInvoiceEditor,
  previewInvoice,
  previewInvoiceCorrection,
  previewInvoiceImport,
  readInvoice,
  readInvoicePage,
  readInvoiceWriteReceipt,
  readInvoiceForPdf,
  readInvoiceSources,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import {
  applyRefresh,
  copyCatalogItem,
  copyCustomer,
  copySupplier,
  invoiceBankAccount,
  invoiceBlockers,
  invoiceInput,
  invoiceIssues,
  previewRefresh,
  type InvoiceInput,
  type InvoiceWrite,
} from "../src/invoice.ts";
import { setInvoiceLock } from "../src/invoice-review-operations.ts";
import { deleteInvoiceDrafts, setInvoiceLocks } from "../src/invoice-batch.ts";
import { prepareInvoiceCopy } from "../src/invoice-copy.ts";
import { listInvoicePayments, recordInvoicePayment } from "../src/invoice-payment-operations.ts";
import { previewInvoiceRenumbering, applyInvoiceRenumbering } from "../src/renumber-operations.ts";
import { updateInvoiceTags } from "../src/invoice-tag-operations.ts";
import { execute } from "../src/operations.ts";
import { defaultAppearance, defaultSupplierSettings } from "../src/supplier.ts";
import { readSupplierSettings, updateSupplierSettings } from "../src/supplier-operations.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const conflict = { code: "conflict" };
const invalid = { code: "invalid_input" };
const missing = { code: "not_found" };
const denied = { code: "access_denied" };
const noReminders = { tags: [], lockVersion: 0, reminderCount: 0, lastReminderAt: null };
const unpaidRow = { ...noReminders, settlement: expect.objectContaining({ status: "unpaid" }) };

function write(invoice: InvoiceInput, id: string = randomUUID(), version = 0) {
  return { organizationId: invoice.organizationId, id, version, requestId: randomUUID(), invoice };
}

// Recreate the receipt format before source UUID normalization and draft account retention.
async function setLegacyReceipt(type: "updated" | "issued", request: InvoiceWrite) {
  const invoice = { ...request.invoice, bankAccountOverride: undefined };
  const requestHash = createHash("sha256")
    .update(JSON.stringify([type, { ...request, invoice }]))
    .digest("hex");
  await db
    .update(invoiceChange)
    .set({ requestHash })
    .where(
      and(
        eq(invoiceChange.organizationId, request.organizationId),
        eq(invoiceChange.requestId, request.requestId)
      )
    );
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
    bankAccount: "1234570/0100",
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

it("accepts a full page of 100 distinct draft deletions or locks, but no more", () => {
  const organizationId = randomUUID();
  const items = Array.from({ length: 100 }, () => ({ id: randomUUID(), version: 1 }));
  const locks = items.map((item) => ({ ...item, lockVersion: 0, requestId: randomUUID() }));
  const extra = { id: randomUUID(), version: 1 };
  expect(deleteInvoiceDrafts.input.safeParse({ organizationId, items }).success).toBe(true);
  expect(
    deleteInvoiceDrafts.input.safeParse({ organizationId, items: [...items, extra] }).success
  ).toBe(false);
  const input = { organizationId, locked: true, items: locks };
  expect(setInvoiceLocks.input.safeParse(input).success).toBe(true);
  expect(
    setInvoiceLocks.input.safeParse({
      ...input,
      items: [...locks, { ...extra, lockVersion: 0, requestId: randomUUID() }],
    }).success
  ).toBe(false);
});

it("applies selections atomically, including draft, revision and lock checks", async () => {
  const { actor, invoice, organizationId } = await example();
  const a = await execute(db, actor, saveInvoiceDraft, write(invoice));
  const b = await execute(db, actor, saveInvoiceDraft, write(invoice));
  const c = await execute(db, actor, issueInvoice, write(invoice));
  const d = await execute(db, actor, issueInvoice, write(invoice));
  const draft = ({ id, version }: typeof a) => ({ id, version });
  const remove = (...items: ReturnType<typeof draft>[]) =>
    execute(db, actor, deleteInvoiceDrafts, { organizationId, items });
  await expect(remove(draft(a), { ...draft(a), id: a.id.toUpperCase() })).rejects.toMatchObject(
    invalid
  );
  await expect(remove(draft(a), draft(c))).rejects.toMatchObject(conflict);
  await expect(remove(draft(a), { ...draft(b), version: b.version + 1 })).rejects.toMatchObject(
    conflict
  );
  await expect(remove(draft(a), draft(b))).resolves.toEqual({ count: 2 });
  const events = await db
    .select({ recordId: operationEvent.recordId })
    .from(operationEvent)
    .where(
      and(
        eq(operationEvent.organizationId, organizationId),
        eq(operationEvent.operation, deleteInvoiceDrafts.name)
      )
    );
  expect(events.map((event) => event.recordId).sort()).toEqual([a.id, b.id].sort());
  const items = [c, d].map((row) => ({ ...draft(row), lockVersion: 0, requestId: randomUUID() }));
  const lock = (rows: typeof items) =>
    execute(db, actor, setInvoiceLocks, { organizationId, items: rows, locked: true });
  await expect(lock([items[0], { ...items[1], lockVersion: 1 }])).rejects.toMatchObject(conflict);
  const versions = async () =>
    (await execute(db, actor, listInvoices, { organizationId })).items.map(
      (row) => row.lockVersion
    );
  expect(await versions()).toEqual([0, 0]);
  await expect(lock(items)).resolves.toEqual({ count: 2 });
  await expect(lock(items)).resolves.toEqual({ count: 2 });
  expect(await versions()).toEqual([1, 1]);

  // A full replay leaves a single batch event without a document. A mixed
  // replay attributes only the newly locked document to the third batch.
  const e = await execute(db, actor, issueInvoice, write(invoice));
  const next = { ...draft(e), lockVersion: 0, requestId: randomUUID() };
  await expect(lock([items[0], next])).resolves.toEqual({ count: 2 });
  const audit = await db
    .select({ recordId: operationEvent.recordId, batchId: operationEvent.batchId })
    .from(operationEvent)
    .where(
      and(
        eq(operationEvent.organizationId, organizationId),
        eq(operationEvent.operation, setInvoiceLocks.name)
      )
    );
  expect(audit.map(({ recordId }) => recordId).sort()).toEqual([c.id, d.id, null, e.id].sort());
  expect(audit.every(({ batchId }) => batchId !== null)).toBe(true);
  expect(new Set(audit.map(({ batchId }) => batchId)).size).toBe(3);
  expect(audit.find((row) => row.recordId === c.id)?.batchId).toBe(
    audit.find((row) => row.recordId === d.id)?.batchId
  );
});

it("copies agreed prices with fresh references and live defaults, without creating a draft", async () => {
  const profile = await example();
  const { actor, organizationId, invoice, settings, item, customer } = profile;
  const original = await execute(
    db,
    actor,
    issueInvoice,
    write({
      ...invoice,
      paymentMethod: "cash",
      orderNumber: "OLD",
      intro: "Služby",
      note: "Děkujeme",
    })
  );
  const key = { organizationId, id: original.id };
  await expect(
    execute(db, actor, prepareInvoiceCopy, {
      ...key,
      organizationId: profile.other,
    })
  ).rejects.toMatchObject(missing);
  const scopes = ["invoice:write", "invoice:read", "directory:read"];
  for (const omitted of scopes) {
    const limited = await delegateGrant(
      profile,
      scopes.filter((scope) => scope !== omitted)
    );
    await expect(execute(db, limited, prepareInvoiceCopy, key)).rejects.toMatchObject(denied);
  }
  const agent = await delegateGrant(profile, scopes);
  const { archived: _, ...contact } = customer;
  const changed = await execute(db, actor, updateCustomer, { ...contact, name: "Nová pekárna" });
  await execute(db, actor, setCatalogItemArchived, {
    organizationId,
    id: item.id,
    version: item.version,
    archived: true,
  });
  const current = await execute(db, actor, readSupplierSettings, { organizationId });
  await execute(db, actor, updateSupplierSettings, {
    ...current,
    bankAccount: "123457/0300",
    dueDays: settings.dueDays + 1,
    vatStatus: "payer",
    dic: "CZ01234567",
  });
  const defaults = await execute(db, actor, prepareInvoice, { organizationId });
  const copy = await execute(db, agent, prepareInvoiceCopy, key);
  expect(copy.warnings).toEqual(["vat_changed"]);
  expect(copy.sourceVersion).toBe(original.version);
  expect(copy.draft).toEqual({
    ...defaults,
    customer: copyCustomer(organizationId, changed),
    intro: original.intro,
    note: original.note,
    paymentMethod: "cash",
    items: [{ ...invoice.items[0], id: expect.any(String), sourceId: null, sourceVersion: null }],
  });
  expect(copy.draft.items[0].id).not.toBe(original.items[0].id);
  expect((await execute(db, actor, listInvoices, { organizationId })).total).toBe(1);
  expect((await execute(db, actor, readInvoice, key)).invoice).toEqual(original);
  const saved = await execute(db, agent, saveInvoiceDraft, write(copy.draft));
  await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: customer.id,
    version: changed.version,
    archived: true,
  });
  expect(
    await execute(db, agent, prepareInvoiceCopy, { organizationId, id: saved.id })
  ).toMatchObject({ warnings: ["customer_unavailable"], draft: { customer: null } });
});

it("reports draft and correction blockers without requiring complete previews or reserving a number", async () => {
  const { actor, base, invoice, organizationId } = await example();
  const id = randomUUID();
  const key = { organizationId, id, version: 0 };
  const blank = { ...base, issueDate: "", dueDate: "" };
  const empty = await execute(db, actor, previewInvoice, { ...key, invoice: blank });
  expect(empty.blockers).toEqual([
    { field: "invoice.customer", code: "required" },
    { field: "invoice.issueDate", code: "required" },
    { field: "invoice.dueDate", code: "required" },
    { field: "invoice.items", code: "required" },
  ]);
  await expect(execute(db, actor, issueInvoice, write(blank, id))).rejects.toMatchObject({
    ...invalid,
    issues: empty.blockers,
  });

  const items = Array.from({ length: 6 }, () => ({
    ...invoice.items[0],
    id: randomUUID(),
    name: " ",
    description: "Private line",
  }));
  const incomplete = { ...invoice, items, dueDate: "2000-01-01" };
  const result = await execute(db, actor, previewInvoice, { ...key, invoice: incomplete });
  expect(result.blockers).toEqual([
    { field: "invoice.dueDate", code: "before_issue_date" },
    ...items.map((_, i) => ({ field: `invoice.items.${i}.name`, code: "required" })),
  ]);
  expect(invoiceIssues(incomplete)).toEqual([
    "Splatnost nemůže předcházet vystavení.",
    "U každé položky vyplňte popis.",
  ]);
  await expect(execute(db, actor, issueInvoice, write(incomplete, id))).rejects.toMatchObject({
    ...invalid,
    issues: result.blockers.slice(0, 5),
  });
  expect((await execute(db, actor, previewInvoice, { ...key, invoice })).blockers).toEqual([]);
  const issued = await execute(db, actor, issueInvoice, write(invoice, id));
  expect(issued.number).toMatch(/-007$/);
  const correction = { ...key, version: issued.version, invoice: { ...invoice, dueDate: "" } };
  const revised = await execute(db, actor, previewInvoiceCorrection, correction);
  expect(revised.blockers).toEqual([{ field: "invoice.dueDate", code: "required" }]);
  await expect(
    execute(db, actor, correctInvoice, { ...correction, requestId: randomUUID() })
  ).rejects.toMatchObject({
    ...invalid,
    issues: revised.blockers,
  });
});

it("reports each missing supplier field while grouping related editor prompts", async () => {
  const { invoice } = await example();
  const fields = {
    ...invoice.supplier.fields,
    vatStatus: "payer" as const,
    dic: "",
    city: "",
    ico: "",
    bankAccount: "",
  };
  const input = {
    ...invoice,
    supplier: { ...invoice.supplier, fields },
    taxDate: "",
    paymentMethod: "bank" as const,
  };
  expect(invoiceBlockers(input)).toEqual([
    { field: "invoice.supplier.fields.ico", code: "required" },
    { field: "invoice.supplier.fields.city", code: "required" },
    { field: "invoice.supplier.fields.dic", code: "required" },
    { field: "invoice.taxDate", code: "required" },
    { field: "invoice.supplier.fields.bankAccount", code: "required" },
  ]);
  expect(invoiceIssues(input)).toEqual([
    "Doplňte IČO a celou adresu dodavatele.",
    "Doplňte DIČ dodavatele.",
    "Vyplňte datum zdanitelného plnění.",
    "Doplňte bankovní účet dodavatele.",
  ]);
});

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

it("shares an agent draft with the editor and blocks draft writes after issuance", async () => {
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
  expect(bySymbol.items).toEqual([{ ...issued, ...unpaidRow }]);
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
    bankAccount: "7654322/0100",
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
  const override = { ...defaultAppearance, template: "compact-v2", color: "blue" } as const;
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
  expect((await execute(db, agent, listInvoices, { organizationId })).items).toEqual([
    { ...issued, ...unpaidRow },
  ]);
  expect((await execute(db, actor, readInvoice, key)).invoice).toEqual(issued);
});

it.each([
  ["logoId", "logoChange"],
  ["stampId", "stampChange"],
] as const)(
  "keeps %s on drafts and issued invoices when the profile image changes or is removed",
  async (field, change) => {
    const { actor, organizationId, invoice } = await example();
    // Simulate a completed upload without needing an object store.
    const setProfileImage = (digest: string) =>
      db
        .update(supplierSettings)
        .set({
          appearance: { ...defaultAppearance, [field]: digest },
          version: sql`${supplierSettings.version} + 1`,
        })
        .where(eq(supplierSettings.organizationId, organizationId));
    const first = "a".repeat(64);
    const second = "b".repeat(64);
    await setProfileImage(first);
    const prepared = await execute(db, actor, prepareInvoice, { organizationId });
    expect(prepared.appearance?.[field]).toBe(first);
    const create = write({ ...invoice, appearance: prepared.appearance });
    const key = { organizationId, id: create.id };
    const draft = await execute(db, actor, saveInvoiceDraft, create);
    expect(draft.appearance?.[field]).toBe(first);

    await setProfileImage(second);
    const latest = await execute(db, actor, prepareInvoice, { organizationId });
    expect(latest.appearance?.[field]).toBe(second);
    const preview = await execute(db, actor, previewInvoice, { ...key, version: 1, invoice });
    expect(preview.invoice.appearance?.[field]).toBe(first);
    const issued = await execute(db, actor, issueInvoice, write(create.invoice, key.id, 1));
    expect(issued.appearance?.[field]).toBe(first);
    const newer = await execute(db, actor, saveInvoiceDraft, write(invoice));
    expect(newer.appearance?.[field]).toBe(second);

    const settings = await execute(db, actor, readSupplierSettings, { organizationId });
    await execute(db, actor, updateSupplierSettings, { ...settings, [change]: null });
    const blank = await execute(db, actor, prepareInvoice, { organizationId });
    expect(blank.appearance).toEqual(defaultAppearance);
    expect((await execute(db, actor, readInvoice, key)).invoice).toEqual(issued);
    const saved = await execute(db, actor, readInvoice, { organizationId, id: newer.id });
    expect(saved.invoice).toEqual(newer);
    const final = await execute(db, actor, issueInvoice, write(invoice, newer.id, 1));
    expect(final.appearance?.[field]).toBe(second);
  }
);

it.each(["logoId", "stampId"] as const)(
  "rejects forged %s references in settings, previews, drafts and issued invoices",
  async (key) => {
    const { actor, settings, invoice } = await example();
    const appearance = { ...defaultAppearance, [key]: "c".repeat(64) };
    await expect(
      execute(db, actor, updateSupplierSettings, { ...settings, appearance })
    ).rejects.toMatchObject(invalid);
    const request = write({ ...invoice, appearance });
    const { requestId: _requestId, ...preview } = request;
    await expect(execute(db, actor, previewInvoice, preview)).rejects.toMatchObject(conflict);
    await expect(execute(db, actor, saveInvoiceDraft, request)).rejects.toMatchObject(conflict);
    await expect(execute(db, actor, issueInvoice, request)).rejects.toMatchObject(conflict);
  }
);

it("can hide the stamp alone and keeps the original signature on the previous revision", async () => {
  const { actor, organizationId, invoice } = await example();
  const logoId = "a".repeat(64);
  const stampId = "b".repeat(64);
  const appearance = { ...defaultAppearance, logoId, stampId };
  await db
    .update(supplierSettings)
    .set({ appearance })
    .where(eq(supplierSettings.organizationId, organizationId));
  await expect(
    execute(
      db,
      actor,
      issueInvoice,
      write({
        ...invoice,
        appearance: { ...appearance, stampId: logoId },
      })
    )
  ).rejects.toMatchObject(conflict);
  const issued = await execute(db, actor, issueInvoice, write(invoice));
  const key = { organizationId, id: issued.id };
  const withoutStamp = { ...invoice, appearance: { ...appearance, stampId: null } };
  const corrected = await execute(
    db,
    actor,
    correctInvoice,
    write(withoutStamp, issued.id, issued.version)
  );
  expect(corrected.appearance).toEqual({ ...appearance, stampId: null });
  const original = await execute(db, actor, readInvoice, { ...key, version: 1 });
  expect(original.invoice.appearance).toEqual(appearance);
  expect(original.events.flatMap((event) => event.changes)).toEqual([
    { field: "appearance.stampId", before: stampId, after: "" },
  ]);
  expect((await execute(db, actor, prepareInvoice, { organizationId })).appearance).toEqual(
    appearance
  );
});

it("keeps classic-v1 through profile refresh, draft issuance, corrections and renumbering", async () => {
  const { actor, organizationId, settings, invoice } = await example();
  const classic = { template: "classic-v1", color: "forest", qrPayment: false } as const;
  const profile = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    appearance: classic,
  });
  const { appearance: _, ...old } = {
    ...invoice,
    supplier: copySupplier(organizationId, profile),
  };
  const draftInput = write(old);
  const draft = await execute(db, actor, saveInvoiceDraft, draftInput);
  expect(draft.appearance).toEqual(classic);
  const year = invoice.issueDate.slice(0, 4);
  const original = await execute(db, actor, issueInvoice, write(old));
  const key = { organizationId, id: original.id };
  expect(original).toMatchObject({ number: year + "-007", appearance: classic });
  const latest = await execute(db, actor, updateSupplierSettings, {
    ...profile,
    city: "Praha",
    nextNumber: 8,
    appearance: { ...classic, template: "classic-v3", color: "violet" },
  });
  await expect(
    execute(db, actor, updateSupplierSettings, { ...profile, nextNumber: 8 })
  ).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, saveInvoiceDraft, draftInput)).toEqual(draft);
  const current = copySupplier(organizationId, latest);
  const refreshed = {
    ...old,
    supplier: applyRefresh(old.supplier, current, previewRefresh(old.supplier, current)),
  };
  const issued = await execute(db, actor, issueInvoice, write(refreshed, draft.id, 1));
  expect(issued).toMatchObject({ number: year + "-008", appearance: classic, supplier: current });
  await expect(
    execute(db, actor, saveInvoiceDraft, write(refreshed, draft.id, 1))
  ).rejects.toMatchObject(conflict);
  const fresh = await execute(db, actor, issueInvoice, write(refreshed));
  expect(fresh).toMatchObject({ number: year + "-009", appearance: latest.appearance });

  const corrected = await execute(db, actor, correctInvoiceBilling, {
    ...key,
    requestId: randomUUID(),
    version: 1,
    supplier: { city: "Brno" },
  });
  expect(corrected).toMatchObject({ version: 2, number: original.number, appearance: classic });
  const changes = [{ id: key.id, number: "HIST-007" }];
  const { approval } = await execute(db, actor, previewInvoiceRenumbering, {
    organizationId,
    changes,
  });
  await execute(db, actor, applyInvoiceRenumbering, { organizationId, changes, approval });
  const read = async (version?: number) =>
    (await execute(db, actor, readInvoice, { ...key, version })).invoice;
  expect(await read()).toMatchObject({ version: 3, number: "HIST-007", appearance: classic });
  expect(await read(2)).toEqual(corrected);
  expect(await read(1)).toEqual(original);
  expect((await execute(db, actor, readSupplierSettings, { organizationId })).nextNumber).toBe(10);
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
  expect(list.items).toEqual([
    { ...detail.invoice, settlement: detail.settlement, ...noReminders },
  ]);
  const { appearance: _, ...old } = invoice;
  const revised = await execute(
    db,
    actor,
    correctInvoice,
    write({ ...old, note: "Archiv" }, id, 1)
  );
  expect(revised.appearance).toBeUndefined();
  expect(
    (await execute(db, actor, readInvoice, { organizationId, id, version: 1 })).invoice
  ).toEqual(detail.invoice);
  const credit = await execute(db, actor, issueCreditNote, {
    organizationId,
    id,
    requestId: randomUUID(),
    version: revised.version,
    paymentVersion: 0,
    issueDate: revised.issueDate,
    taxDate: "",
    reason: "Vrácení",
    lines: [{ id: revised.items[0].id, netHalere: 100 }],
  });
  expect(credit.appearance).toEqual({ template: "classic-v1", color: "plum", qrPayment: false });
  await expect(
    execute(db, actor, prepareInvoiceCopy, { organizationId, id: credit.id })
  ).rejects.toMatchObject(invalid);
});

it("shows invoice readers only the count and latest send time of successful reminders across revisions", async () => {
  const profile = await example();
  const { actor, organizationId, invoice } = profile;
  const reader = await delegateGrant(profile, ["invoice:read"]);
  const overdue = { ...invoice, issueDate: "2020-01-01", dueDate: "2020-01-15" };
  const other = await execute(db, actor, issueInvoice, write(overdue));
  const issued = await execute(db, actor, issueInvoice, write(overdue));
  const revised = await execute(
    db,
    actor,
    correctInvoice,
    write({ ...overdue, note: "Děkujeme." }, issued.id, issued.version)
  );
  const delivery = {
    organizationId,
    invoiceId: issued.id,
    version: revised.version,
    requestHash: "hash",
    recipient: "private@example.test",
    subject: "Private subject",
    message: "Private message",
    replyTo: "owner@example.test",
    fromAddress: "sender@example.test",
    userId: actor.userId,
    surface: "web",
  };
  const reminder = {
    ...delivery,
    kind: "reminder",
    paymentVersion: 0,
    outstandingHalere: issued.totals.grossHalere,
  } as const;
  const latest = new Date("2020-01-23T23:15:00Z");
  await db.insert(invoiceDelivery).values([
    { ...reminder, requestId: randomUUID(), status: "sent", createdAt: latest, sentAt: latest },
    {
      ...reminder,
      requestId: randomUUID(),
      version: issued.version,
      status: "sent",
      createdAt: new Date("2020-01-16"),
      sentAt: new Date("2020-01-16"),
    },
    // A prior failure must not randomly outrank a successful retry when a
    // multi-row insert assigns all deliveries the same creation timestamp.
    { ...reminder, requestId: randomUUID(), status: "failed", createdAt: new Date("2020-01-15") },
    { ...reminder, requestId: randomUUID(), status: "queued", createdAt: new Date("2020-01-26") },
    {
      ...delivery,
      requestId: randomUUID(),
      status: "sent",
      createdAt: new Date("2020-01-25"),
      sentAt: new Date("2020-01-25"),
    },
  ]);
  const list = await execute(db, reader, listInvoices, { organizationId, status: "overdue" });
  expect(list.items).toEqual(
    expect.arrayContaining([
      { ...revised, ...unpaidRow, reminderCount: 2, lastReminderAt: latest.toISOString() },
      { ...other, ...unpaidRow },
    ])
  );
  expect(list.total).toBe(2);
});

it("preserves an unissued draft when its formatted number collides with an earlier series", async () => {
  const { actor, organizationId, invoice, settings } = await example();
  const year = invoice.issueDate.slice(0, 4);
  const custom = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    numberFormat: "custom",
    numberPrefix: year,
    numberSeparator: "",
    numberDigits: 1,
  });
  const earlier = await execute(
    db,
    actor,
    issueInvoice,
    write({
      ...invoice,
      supplier: copySupplier(organizationId, custom),
      issueDate: "2001-01-01",
      dueDate: "2001-01-15",
    })
  );
  expect(earlier.number).toBe(year + "20011");
  const current = await execute(db, actor, updateSupplierSettings, {
    ...custom,
    numberFormat: "year",
    numberPrefix: "",
    nextNumber: 20011,
  });
  const form = { ...invoice, supplier: copySupplier(organizationId, current) };
  const draft = await execute(db, actor, saveInvoiceDraft, write(form));
  await expect(
    execute(db, actor, issueInvoice, write(form, draft.id, draft.version))
  ).rejects.toMatchObject(conflict);
  expect((await execute(db, actor, readInvoice, { organizationId, id: draft.id })).invoice).toEqual(
    draft
  );
});

it("continues after exact historical numbers without consuming holes or mixing series", async () => {
  const { actor, organizationId, invoice, settings } = await example();
  const year = invoice.issueDate.slice(0, 4);
  await execute(db, actor, issueInvoice, write(invoice));
  const prefix = "F.Č_";
  const numbers = [
    year + "-008",
    year + "-021",
    year + "-0220", // wrong padding
    year + "-999x",
    year + "-1234567",
    Number(year) + 1 + "-999",
    prefix + year + "0024",
    prefix + year + "999",
    "F.ČX" + year + "9001",
  ];
  for (const number of numbers) {
    await execute(db, actor, importInvoice, {
      ...write(invoice),
      source: "archivace",
      externalId: randomUUID(),
      number,
    });
  }
  const current = await execute(db, actor, readSupplierSettings, { organizationId });
  expect(current.nextNumber).toBe(22);
  expect((await execute(db, actor, issueInvoice, write(invoice))).number).toBe(year + "-022");
  const custom = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    numberFormat: "custom",
    numberPrefix: prefix,
    numberSeparator: "",
    numberDigits: 4,
    nextNumber: 23,
  });
  expect(custom.nextNumber).toBe(25);
  const form = { ...invoice, supplier: copySupplier(organizationId, custom) };
  const next = await execute(db, actor, issueInvoice, write(form));
  expect(next.number).toBe(prefix + year + "0025");
  expect(next.variableSymbol).toBe(year + "0025");
  await execute(db, actor, importInvoice, {
    ...write(form),
    source: "archivace",
    externalId: randomUUID(),
    number: prefix + year + "10000",
  });
  const continued = await execute(db, actor, importInvoice, {
    ...write(form),
    source: "migrace",
    externalId: randomUUID(),
    numbering: "automatic",
  });
  expect(continued.number).toBe(prefix + year + "10001");
});

it("confirms only the current UI write for the same actor, action and document", async () => {
  const { actor, invoice, organizationId, other } = await example();
  const request = write(invoice);
  const { id, requestId, version } = request;
  const receipt = { organizationId, id, requestId, version, type: "created" };
  const lookup = (changes = {}) =>
    execute(db, actor, readInvoiceWriteReceipt, { ...receipt, ...changes });
  expect(await lookup()).toBeNull();
  const draft = await execute(db, actor, saveInvoiceDraft, request);
  expect(await lookup()).toEqual({ version: draft.version, updatedAt: draft.updatedAt });
  for (const change of [
    { id: randomUUID() },
    { requestId: randomUUID() },
    { version: 1 },
    { type: "issued" },
    { organizationId: other },
  ]) {
    expect(await lookup(change)).toBeNull();
  }
  const colleague = await fixture();
  await db.insert(member).values({
    id: randomUUID(),
    organizationId,
    userId: colleague.actor.userId,
    role: "owner",
    createdAt: new Date(),
  });
  expect(await execute(db, colleague.actor, readInvoiceWriteReceipt, receipt)).toBeNull();
  const next = write(invoice, id, draft.version);
  await execute(db, { ...actor, surface: "webmcp" }, issueInvoice, next);
  expect(await lookup()).toBeNull();
  expect(
    await lookup({ requestId: next.requestId, version: draft.version, type: "issued" })
  ).toBeNull();
});

it("rolls back the invoice, number, receipt and audit together before a retry", async () => {
  const { actor, invoice, organizationId } = await example();
  const request = write(invoice);
  const interrupted = new Error("disconnect before commit");
  await expect(
    db.transaction(async (tx) => {
      await execute(tx, actor, issueInvoice, request);
      throw interrupted;
    })
  ).rejects.toBe(interrupted);
  expect(await db.select().from(invoices).where(eq(invoices.id, request.id))).toHaveLength(0);
  expect(
    await db.select().from(invoiceChange).where(eq(invoiceChange.requestId, request.requestId))
  ).toHaveLength(0);
  expect(
    await db.select().from(operationEvent).where(eq(operationEvent.recordId, request.id))
  ).toHaveLength(0);
  expect((await execute(db, actor, readSupplierSettings, { organizationId })).nextNumber).toBe(7);
  const issued = await execute(db, actor, issueInvoice, request);
  expect(issued.number).toBe(invoice.issueDate.slice(0, 4) + "-007");
  expect(await execute(db, actor, issueInvoice, request)).toEqual(issued);
});

it("asks a legacy form without a series year to refresh before saving", async () => {
  const { actor, settings, organizationId } = await example();
  const { seriesYear: _, ...legacy } = settings;
  await expect(
    execute(db, actor, updateSupplierSettings, { ...legacy, nextNumber: 88 })
  ).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, readSupplierSettings, { organizationId })).toEqual(settings);
});

it("rejects a stale December form across Prague midnight, even at the same version", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2031-12-31T22:59:59Z"));
    const { actor, settings, organizationId } = await example();
    vi.setSystemTime(new Date("2031-12-31T23:00:00Z"));
    await expect(
      execute(db, actor, updateSupplierSettings, { ...settings, city: "Praha" })
    ).rejects.toMatchObject(conflict);
    expect(await execute(db, actor, readSupplierSettings, { organizationId })).toMatchObject({
      version: settings.version,
      city: settings.city,
      nextNumber: 1,
    });
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the unused December start after selecting a new January start", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2031-12-31T22:59:59Z"));
    const { actor, invoice, organizationId } = await example();
    vi.setSystemTime(new Date("2031-12-31T23:00:00Z"));
    const current = await execute(db, actor, readSupplierSettings, { organizationId });
    const updated = await execute(db, actor, updateSupplierSettings, {
      ...current,
      nextNumber: 42,
    });
    const now = await execute(db, actor, prepareInvoice, { organizationId });
    const issue = (issueDate: string) =>
      execute(db, actor, issueInvoice, write({ ...invoice, supplier: now.supplier, issueDate }));
    expect((await issue("2031-12-31")).number).toBe("2031-007");
    expect((await issue("2032-01-01")).number).toBe("2032-042");
    expect((await issue("2031-12-31")).number).toBe("2031-008");
    expect(await execute(db, actor, readSupplierSettings, { organizationId })).toEqual({
      ...updated,
      nextNumber: 43,
    });
  } finally {
    vi.useRealTimers();
  }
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
    issuedSummary: {
      count: 1,
      paymentCount: 0,
      refundCount: 0,
      grossHalere: "1260000",
      paidHalere: "0",
      outstandingHalere: "1260000",
      unpaidCount: 1,
      overdueCount: 1,
      overdueHalere: "1260000",
    },
    overdueCount: 1,
    draftCount: 1,
    unpaidCount: 4,
    paidCount: 0,
    items: [{ ...past, ...unpaidRow }],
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

it("resolves catalog UUIDs consistently across integration clients and repeated lines", async () => {
  const { actor, invoice, item } = await example();
  const second = { ...invoice.items[0], id: randomUUID(), sourceId: item.id.toUpperCase() };
  const command = write({ ...invoice, items: [...invoice.items, second] });
  const issued = await execute(db, actor, issueInvoice, command);
  expect(issued.items.map((line) => line.sourceId)).toEqual([item.id, item.id]);
});

it("replays import receipts with old source UUID casing without accepting different references", async () => {
  const { actor, invoice, organizationId } = await example();
  const customer = { ...invoice.customer, sourceId: invoice.customer.sourceId.toUpperCase() };
  const items = invoice.items.map((item) => ({ ...item, sourceId: item.sourceId.toUpperCase() }));
  const request = {
    ...write({ ...invoice, customer, items }),
    source: "archivace",
    externalId: "old",
    number: "FB20210021",
    variableSymbol: "000021",
  };
  const issued = await execute(db, actor, importInvoice, request);
  const parsed = importInvoice.input.parse(request);
  await db
    .update(invoices)
    .set({ customer, items })
    .where(and(eq(invoices.organizationId, organizationId), eq(invoices.id, request.id)));
  await setLegacyReceipt("issued", {
    ...parsed,
    invoice: {
      ...parsed.invoice,
      customer: { ...parsed.invoice.customer, sourceId: customer.sourceId },
      items: parsed.invoice.items.map((item, index) => ({
        ...item,
        sourceId: items[index].sourceId,
      })),
    },
  });
  expect(await execute(db, actor, importInvoice, request)).toEqual(issued);
  for (const changes of [
    { customer: { ...customer, sourceId: randomUUID() } },
    { items: [{ ...items[0], sourceId: randomUUID() }] },
    { note: "Different invoice" },
  ]) {
    await expect(
      execute(db, actor, importInvoice, {
        ...request,
        invoice: { ...invoice, ...changes },
      })
    ).rejects.toMatchObject(conflict);
  }
});

it("continues a padded series and snapshots invoice defaults independently of catalog and future changes", async () => {
  const { actor, organizationId, settings, invoice } = await example();
  const key = { organizationId };
  const saved = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    defaultPaymentMethod: "cash",
    defaultUnit: "hod",
    defaultIntro: "Školení za měsíc",
    numberFormat: "custom",
    numberPrefix: "FB",
    numberSeparator: "",
    numberDigits: 4,
    nextNumber: 43,
  });
  const { draft, defaultUnit } = await execute(db, actor, prepareInvoiceEditor, key);
  expect(defaultUnit).toBe("hod");
  expect(draft).toMatchObject({ paymentMethod: "cash", intro: "Školení za měsíc" });
  const input = { ...draft, customer: invoice.customer, items: invoice.items };
  const year = input.issueDate.slice(0, 4);
  const first = await execute(db, actor, saveInvoiceDraft, write(input));
  const changed = await execute(db, actor, updateSupplierSettings, {
    ...saved,
    defaultPaymentMethod: "bank",
    defaultIntro: "Jiné služby",
    defaultUnit: "ks",
  });
  expect((await execute(db, actor, readInvoice, { ...key, id: first.id })).invoice).toEqual(first);
  const issued = await execute(db, actor, issueInvoice, write(input, first.id, first.version));
  expect(issued).toMatchObject({
    number: "FB" + year + "0043",
    variableSymbol: year + "0043",
    intro: draft.intro,
    paymentMethod: "cash",
    items: [{ unit: "osoba" }],
  });
  await expect(execute(db, actor, updateSupplierSettings, changed)).rejects.toMatchObject(conflict);
  const corrected = await execute(
    db,
    actor,
    correctInvoice,
    write({ ...input, intro: "Opravený úvod" }, first.id, issued.version)
  );
  expect(corrected.intro).toBe("Opravený úvod");
  const before = await execute(db, actor, readInvoice, {
    ...key,
    id: first.id,
    version: issued.version,
  });
  expect(before.invoice.intro).toBe(draft.intro);
  expect(before.events[0].changes).toEqual([
    { field: "intro", before: draft.intro, after: corrected.intro },
  ]);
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
  const secondary = "19-123457/0300";
  const foreign = "7654322/0800";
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
    bankAccountLabels: { [secondary]: "E-shop", [settings.bankAccount]: "Provoz" },
  });
  const choices = await execute(db, actor, listInvoiceAccountChoices, key);
  expect(choices.bankAccountLabels).toEqual({
    [secondary]: "E-shop",
    [settings.bankAccount]: "Provoz",
  });
  expect(await execute(db, writer, listInvoiceBankAccounts, key)).toEqual({
    bankAccount: settings.bankAccount,
    additionalBankAccounts: [secondary],
  });
  const defaults = await execute(db, writer, prepareInvoice, key);
  expect(defaults.supplier.fields).not.toHaveProperty("additionalBankAccounts");
  expect(defaults.supplier.fields).not.toHaveProperty("bankAccountLabels");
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
  const page = await execute(db, actor, readInvoicePage, { ...key, id: draft.id });
  expect(page.bankAccountLabels).toEqual({ [secondary]: "E-shop" });
  expect(JSON.stringify(page.detail)).not.toContain("E-shop");
  const primary = await execute(
    db,
    writer,
    issueInvoice,
    write({ ...invoice, bankAccountOverride: settings.bankAccount }, draft.id, 2)
  );
  expect(invoiceBankAccount(primary)).toBe(settings.bankAccount);
});

it("keeps a draft's selected account for clients that omit the override unless explicitly reset", async () => {
  const { actor, organizationId, settings, invoice } = await example();
  const account = "123457/0100";
  const profile = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    additionalBankAccounts: [account],
  });
  const form = {
    ...invoice,
    supplier: copySupplier(organizationId, profile),
    bankAccountOverride: account,
  };
  const { bankAccountOverride: _, ...legacy } = form;
  const { id } = await execute(db, actor, saveInvoiceDraft, write(form));
  const edit = write({ ...legacy, note: "Edited by a client without an account selector" }, id, 1);
  const { requestId: _requestId, ...preview } = edit;
  expect(invoiceBankAccount((await execute(db, actor, previewInvoice, preview)).invoice)).toBe(
    account
  );
  const saved = await execute(db, actor, saveInvoiceDraft, edit);
  expect(invoiceBankAccount(saved)).toBe(account);
  expect(await execute(db, actor, saveInvoiceDraft, edit)).toEqual(saved);
  const reset = { ...edit.invoice, bankAccountOverride: null };
  await expect(
    execute(db, actor, saveInvoiceDraft, { ...edit, invoice: reset })
  ).rejects.toMatchObject(conflict);
  const clear = write(reset, id, 2);
  const cleared = await execute(db, actor, saveInvoiceDraft, clear);
  expect(cleared.bankAccountOverride).toBeNull();
  expect(invoiceBankAccount(cleared)).toBe(settings.bankAccount);
  expect(await execute(db, actor, saveInvoiceDraft, clear)).toEqual(cleared);
  await expect(
    execute(db, actor, saveInvoiceDraft, {
      ...clear,
      invoice: edit.invoice,
    })
  ).rejects.toMatchObject(conflict);
});

it.each(["updated", "issued"] as const)(
  "replays an old %s draft receipt with an omitted account",
  async (type) => {
    const { actor, invoice } = await example();
    const draft = await execute(db, actor, saveInvoiceDraft, write(invoice));
    const { bankAccountOverride: _, ...withoutAccount } = invoice;
    const request = write({ ...withoutAccount, note: "Old client" }, draft.id, draft.version);
    const operation = type === "updated" ? saveInvoiceDraft : issueInvoice;
    const saved = await execute(db, actor, operation, request);
    await setLegacyReceipt(type, operation.input.parse(request));
    expect(await execute(db, actor, operation, request)).toEqual(saved);
    await expect(
      execute(db, actor, operation, {
        ...request,
        invoice: { ...request.invoice, note: "Changed" },
      })
    ).rejects.toMatchObject(conflict);
  }
);

it("retains a saved override after removal and does not offer it for new invoices", async () => {
  const { actor, organizationId, settings, invoice } = await example();
  const account = "123457/0100";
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
  const { bankAccountOverride: _, ...legacy } = transfer;
  const command = write({ ...legacy, note: "Saved transfer details" }, id, 1);
  const issued = await execute(db, actor, issueInvoice, command);
  expect(invoiceBankAccount(issued)).toBe(account);
  expect((await execute(db, actor, readInvoice, { organizationId, id })).invoice).toEqual(issued);
});

it("previews and corrects amounts, VAT, dates and billing fields without renumbering or losing issued revisions", async () => {
  const { actor, organizationId, invoice, settings } = await example();
  const draft = await execute(db, actor, saveInvoiceDraft, write(invoice));
  const key = { organizationId, id: draft.id };
  const read = (version?: number) => execute(db, actor, readInvoice, { ...key, version });
  await expect(read(1)).rejects.toMatchObject(missing);
  await expect(execute(db, actor, correctInvoice, write(invoice, key.id, 1))).rejects.toMatchObject(
    conflict
  );
  const original = await execute(db, actor, issueInvoice, write(invoice, key.id, 1));
  const account = "123457/0100";
  const updated = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    nextNumber: 8,
    vatStatus: "payer",
    dic: "CZ01234567",
    additionalBankAccounts: [account],
    variableSymbol: false,
  });
  const customer = await execute(db, actor, createCustomer, { organizationId, name: "Čajovna" });
  const corrected = {
    ...invoice,
    supplier: copySupplier(organizationId, updated),
    customer: copyCustomer(organizationId, customer),
    issueDate: "2001-10-01",
    dueDate: "2001-10-15",
    taxDate: "2001-09-30",
    bankAccountOverride: account,
    items: [{ ...invoice.items[0], priceHalere: 10_000, quantity: "3", vatRate: 21 }],
    orderNumber: "OBJ-314",
  };
  const preview = await execute(db, actor, previewInvoiceCorrection, {
    ...key,
    version: 2,
    invoice: corrected,
  });
  expect(preview).toMatchObject({
    number: original.number,
    symbol: original.variableSymbol,
    totals: { netHalere: 30_000, vatHalere: 6_300, grossHalere: 36_300 },
  });
  expect((await read()).invoice).toEqual(original);
  const first = await execute(db, actor, correctInvoice, write(corrected, key.id, 2));
  expect(first).toMatchObject({
    ...corrected,
    ...key,
    number: original.number,
    variableSymbol: original.variableSymbol,
    issuedAt: original.issuedAt,
    createdAt: original.createdAt,
    totals: preview.totals,
    version: 3,
    status: "issued",
  });
  const final = await execute(
    db,
    actor,
    correctInvoice,
    write({ ...corrected, note: "Děkujeme" }, key.id, 3)
  );
  const detail = await read(2);
  expect(detail.invoice).toEqual(original);
  expect(
    (await execute(db, actor, readInvoice, { ...key, id: key.id.toUpperCase(), version: 2 }))
      .invoice
  ).toEqual(original);
  expect(detail.latestVersion).toBe(4);
  expect(detail.events).toMatchObject([
    { type: "corrected", version: 4, changes: [{ field: "note", before: "", after: "Děkujeme" }] },
    { type: "corrected", version: 3, actor: "Test" },
    { type: "issued", version: 2, changes: [] },
    { type: "created", version: 1, changes: [] },
  ]);
  expect(detail.events[1].changes).toEqual(
    expect.arrayContaining([
      { field: "totals.grossHalere", before: "1260000", after: "36300" },
      { field: "customer.name", before: "Pekárna", after: "Čajovna" },
      {
        field: "items.1.priceHalere",
        itemName: invoice.items[0].name,
        before: "70000",
        after: "10000",
      },
    ])
  );
  expect((await read(3)).invoice).toEqual(first);
  expect((await read(4)).invoice).toEqual(final);
  expect((await read()).invoice).toEqual(final);
  await expect(read(1)).rejects.toMatchObject(missing);
  await expect(read(5)).rejects.toMatchObject(missing);
  await expect(read(0)).rejects.toMatchObject(invalid);
  const search = (search: string) => execute(db, actor, listInvoices, { organizationId, search });
  expect((await search("cajovna")).items).toEqual([{ ...final, ...unpaidRow }]);
  expect((await search("OBJ-314")).items).toEqual([{ ...final, ...unpaidRow }]);
  expect((await search("pekarna")).total).toBe(0);
  expect((await execute(db, actor, readSupplierSettings, { organizationId })).nextNumber).toBe(8);
  expect((await execute(db, actor, issueInvoice, write(corrected))).number).toBe("2001-001");
});

it("keeps draft previews and issued previews separate even with write-only grants", async () => {
  const profile = await example();
  const { actor, organizationId, invoice } = profile;
  const writer = await delegateGrant(profile, ["invoice:write"]);
  const agent = await delegateGrant(profile, ["invoice:corrections:write"]);
  const draft = await execute(db, writer, saveInvoiceDraft, write(invoice));
  const input = { organizationId, id: draft.id, version: draft.version, invoice };
  await expect(execute(db, agent, previewInvoiceCorrection, input)).rejects.toMatchObject(conflict);
  await expect(execute(db, agent, previewInvoice, input)).rejects.toMatchObject(denied);
  const issued = await execute(db, writer, issueInvoice, write(invoice, draft.id, draft.version));
  const edit = { ...input, version: issued.version, invoice: { ...invoice, note: "Preview" } };
  await expect(execute(db, writer, previewInvoice, edit)).rejects.toMatchObject(conflict);
  await expect(execute(db, writer, previewInvoiceCorrection, edit)).rejects.toMatchObject(denied);
  await expect(execute(db, agent, previewInvoiceCorrection, input)).rejects.toMatchObject(conflict);
  expect(await execute(db, agent, previewInvoiceCorrection, edit)).toMatchObject({
    number: issued.number,
    symbol: issued.variableSymbol,
    invoice: { note: "Preview" },
  });
  expect((await execute(db, actor, readInvoice, { organizationId, id: draft.id })).invoice).toEqual(
    issued
  );
});

it("requires an explicit account choice when previewing or saving a correction", async () => {
  const { actor, organizationId, invoice, settings } = await example();
  const account = "123457/0100";
  const updated = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    additionalBankAccounts: [account],
  });
  const transfer = {
    ...invoice,
    supplier: copySupplier(organizationId, updated),
    bankAccountOverride: account,
  };
  const { id, version } = await execute(db, actor, issueInvoice, write(transfer));
  const { bankAccountOverride: _, ...omitted } = transfer;
  const input = { organizationId, id, version, invoice: omitted };
  await expect(execute(db, actor, previewInvoiceCorrection, input)).rejects.toMatchObject(invalid);
  await expect(
    execute(db, actor, correctInvoice, write(omitted, id, version))
  ).rejects.toMatchObject(invalid);
  const reset = { ...transfer, bankAccountOverride: null };
  const preview = await execute(db, actor, previewInvoiceCorrection, { ...input, invoice: reset });
  expect(invoiceBankAccount(preview.invoice)).toBe(settings.bankAccount);
  const corrected = await execute(db, actor, correctInvoice, write(reset, id, version));
  expect(corrected.bankAccountOverride).toBeNull();
  expect(invoiceBankAccount(corrected)).toBe(settings.bankAccount);
});

it("checks correction permissions and versions, coalesces retries and rejects competing corrections", async () => {
  const profile = await example();
  const { actor, organizationId, invoice, memberId } = profile;
  const writer = await delegateGrant(profile, ["invoice:write", "invoice:read"]);
  const agent = await delegateGrant(profile, ["invoice:corrections:write"]);
  const issued = await execute(db, writer, issueInvoice, write(invoice));
  const key = { organizationId, id: issued.id };
  const command = write({ ...invoice, note: "A" }, key.id, 1);
  await expect(execute(db, writer, correctInvoice, command)).rejects.toMatchObject(denied);
  await expect(execute(db, writer, saveInvoiceDraft, command)).rejects.toMatchObject(conflict);
  await expect(execute(db, writer, issueInvoice, command)).rejects.toMatchObject(conflict);
  const [first, retry] = await Promise.all([
    execute(db, agent, correctInvoice, command),
    execute(db, agent, correctInvoice, command),
  ]);
  expect(first.version).toBe(2);
  expect(retry).toEqual(first);
  await expect(execute(db, agent, correctInvoice, { ...command, invoice })).rejects.toMatchObject(
    conflict
  );
  const race = await Promise.allSettled(
    ["B", "C"].map((note) =>
      execute(db, actor, correctInvoice, write({ ...invoice, note }, key.id, 2))
    )
  );
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(race.find((r) => r.status === "rejected")?.reason).toMatchObject(conflict);
  await expect(execute(db, agent, correctInvoice, command)).rejects.toMatchObject(conflict);
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  const edit = write({ ...invoice, note: "D" }, key.id, 3);
  await expect(execute(db, actor, correctInvoice, edit)).rejects.toMatchObject(denied);
  await expect(execute(db, agent, correctInvoice, edit)).rejects.toMatchObject(denied);
  const historical = await execute(db, actor, readInvoice, { ...key, version: 1 });
  expect(historical.invoice).toEqual(issued);
  expect(historical.events).toHaveLength(3);
  expect(historical.events[1]).toMatchObject({ actor: "Test · MCP", type: "corrected" });
});

it("rejects empty or incomplete corrections, forged snapshots and unrelated profile references", async () => {
  const { actor, organizationId, invoice, other } = await example();
  const original = await execute(db, actor, issueInvoice, write(invoice));
  const key = { organizationId, id: original.id };
  const correct = (changes: Partial<InvoiceInput>) =>
    execute(db, actor, correctInvoice, write({ ...invoice, ...changes }, original.id, 1));
  await expect(correct({})).rejects.toMatchObject(invalid);
  await expect(correct({ customer: null })).rejects.toMatchObject(invalid);
  await expect(correct({ items: [] })).rejects.toMatchObject(invalid);
  await expect(correct({ dueDate: "2001-01-01" })).rejects.toMatchObject(invalid);
  await expect(correct({ bankAccountOverride: "7654322/0100" })).rejects.toMatchObject(conflict);
  await expect(
    correct({ appearance: { ...defaultAppearance, logoId: "d".repeat(64) } })
  ).rejects.toMatchObject(conflict);
  const customer = structuredClone(invoice.customer);
  customer.fields.city = "Praha";
  await expect(correct({ customer })).rejects.toMatchObject(conflict);
  await expect(correct({ customer: { ...customer, organizationId: other } })).rejects.toMatchObject(
    invalid
  );
  expect((await execute(db, actor, readInvoice, key)).invoice).toEqual(original);
  await correct({ note: "A" });
  await expect(
    execute(db, actor, readInvoice, { ...key, organizationId: other, version: 1 })
  ).rejects.toMatchObject(missing);
  await db
    .update(invoiceChange)
    .set({ previousInvoice: { ...original, organizationId: other } })
    .where(and(eq(invoiceChange.type, "corrected"), eq(invoiceChange.invoiceId, key.id)));
  await expect(execute(db, actor, readInvoice, { ...key, version: 1 })).rejects.toMatchObject(
    missing
  );
  await expect(execute(db, actor, readInvoiceForPdf, { ...key, version: 1 })).rejects.toMatchObject(
    missing
  );
});

it("keeps the legacy template and archived sources when reordering same-name lines", async () => {
  const { actor, organizationId, invoice, customer, item } = await example();
  const [first] = invoice.items;
  const second = { ...first, id: randomUUID(), quantity: "1" };
  invoice.items.push(second);
  const { id } = await execute(db, actor, issueInvoice, write(invoice));
  await db.update(invoices).set({ appearance: null }).where(eq(invoices.id, id));
  await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: customer.id,
    version: 1,
    archived: true,
  });
  await execute(db, actor, setCatalogItemArchived, {
    organizationId,
    id: item.id,
    version: 1,
    archived: true,
  });
  const { appearance: _, ...legacy } = invoice;
  const updated = { ...legacy, items: [second, first] };
  const preview = await execute(db, actor, previewInvoiceCorrection, {
    organizationId,
    id,
    version: 1,
    invoice: updated,
  });
  expect(preview.invoice.appearance).toBeUndefined();
  expect(preview.invoice.items).toEqual(updated.items);
  const corrected = await execute(db, actor, correctInvoice, write(updated, id, 1));
  expect(corrected.appearance).toBeUndefined();
  expect(corrected.customer).toEqual(invoice.customer);
  expect(corrected.items).toEqual(updated.items);
  const latest = await execute(db, actor, readInvoice, { organizationId, id });
  expect(latest.invoice.items).toEqual(updated.items);
  expect(latest.events[0].changes).toEqual([
    { field: "items.1.position", itemName: second.name, before: "2", after: "1" },
    { field: "items.2.position", itemName: first.name, before: "1", after: "2" },
  ]);
  const old = await execute(db, actor, readInvoice, { organizationId, id, version: 1 });
  expect(old.invoice.appearance).toBeUndefined();
  expect(old.invoice.items).toEqual([first, second]);
});

it("imports originals independently of live identities and corrects one archived snapshot without changing the parties", async () => {
  const profile = await example();
  const { actor, organizationId, invoice, customer, settings } = profile;
  const writer = await delegateGrant(profile, ["invoice:write"]);
  const editor = await delegateGrant(profile, ["invoice:corrections:write"]);
  const historic = {
    ...invoice,
    issueDate: "2021-06-02",
    dueDate: "2021-06-16",
    supplier: {
      ...invoice.supplier,
      fields: { ...invoice.supplier.fields, name: "Podnikatel", ico: "11223344" },
    },
    customer: {
      ...invoice.customer,
      fields: {
        ...invoice.customer.fields,
        name: "Dřívější pekařství",
        street: "Jiná 6",
        dic: "CZ12345678",
      },
    },
  };
  const draft = write(historic);
  const request = {
    ...draft,
    source: "Archivace",
    externalId: "A01",
    number: "20210021",
    variableSymbol: "0000000021",
    tags: [{ name: "archivace", color: "#008811" }],
    expectedGrossHalere: 1_260_000,
  };
  const key = { organizationId, id: request.id };
  await expect(execute(db, writer, issueInvoice, draft)).rejects.toMatchObject(conflict);
  await expect(execute(db, editor, importInvoice, request)).rejects.toMatchObject(denied);
  await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: customer.id,
    version: customer.version,
    archived: true,
  });
  const imported = await execute(db, writer, importInvoice, request);
  expect(imported).toMatchObject({
    number: request.number,
    variableSymbol: request.variableSymbol,
    importedFrom: { source: "archivace", externalId: "A01", numbering: "original" },
    supplier: historic.supplier,
    customer: historic.customer,
  });
  expect(await execute(db, writer, importInvoice, request)).toEqual(imported);
  await expect(
    execute(db, writer, importInvoice, { ...request, variableSymbol: null })
  ).rejects.toMatchObject(conflict);
  await execute(db, writer, updateInvoiceTags, {
    organizationId,
    ids: [key.id],
    remove: ["ARCHIVACE"],
  });
  await execute(db, writer, importInvoice, request);
  expect((await execute(db, actor, readInvoice, key)).tags).toEqual([]);
  const correction = {
    ...key,
    version: 1,
    requestId: randomUUID(),
    supplier: { ico: "98765432" },
    customer: { city: "Ostrava", dic: "SKUPINOVE_DPH" },
  };
  await expect(execute(db, writer, correctInvoiceBilling, correction)).rejects.toMatchObject(
    denied
  );
  await expect(
    execute(db, editor, correctInvoiceBilling, {
      ...correction,
      supplier: { bankAccount: "456/0100" },
    })
  ).rejects.toMatchObject(invalid);
  const corrected = await execute(db, editor, correctInvoiceBilling, correction);
  expect(await execute(db, editor, correctInvoiceBilling, correction)).toEqual(corrected);
  expect(corrected).toMatchObject({
    version: 2,
    supplier: { fields: { ico: "98765432", name: "Podnikatel" } },
    customer: { fields: { city: "Ostrava", dic: "CZ12345678" } },
    number: request.number,
    variableSymbol: request.variableSymbol,
    importedFrom: imported.importedFrom,
    issuedAt: imported.issuedAt,
  });
  expect((await execute(db, actor, readInvoice, { ...key, version: 1 })).invoice).toEqual(imported);
  expect((await execute(db, actor, readSupplierSettings, { organizationId })).ico).toEqual(
    settings.ico
  );
  expect(await execute(db, actor, listCustomers, { organizationId, archived: true })).toMatchObject(
    { items: [{ name: customer.name, city: customer.city }] }
  );
  await execute(db, actor, setInvoiceLock, {
    ...key,
    version: 2,
    lockVersion: 0,
    locked: true,
    requestId: randomUUID(),
  });
  await expect(
    execute(db, editor, correctInvoiceBilling, {
      ...correction,
      requestId: randomUUID(),
      version: 2,
      supplier: { name: "Další" },
    })
  ).rejects.toMatchObject(conflict);
});

it("retains a historical account inline without enrolling it or allowing new payment overrides", async () => {
  const profile = await example();
  const { actor, organizationId, invoice, settings } = profile;
  const writer = await delegateGrant(profile, ["invoice:write"]);
  const historical = "19-0001234567/0800";
  const values = {
    ...invoice,
    supplier: {
      ...invoice.supplier,
      fields: { ...invoice.supplier.fields, bankAccount: historical },
    },
  };
  const input = { ...write(values), number: "HIST-0002", source: "archivace", externalId: "A2" };
  await expect(execute(db, writer, issueInvoice, write(values))).rejects.toMatchObject(conflict);
  await expect(execute(db, writer, saveInvoiceDraft, write(values))).rejects.toMatchObject(
    conflict
  );
  await expect(
    execute(db, writer, importInvoice, {
      ...input,
      invoice: { ...invoice, bankAccountOverride: historical },
    })
  ).rejects.toMatchObject(conflict);
  expect(invoiceBlockers(values)).toEqual([
    { field: "invoice.supplier.fields.bankAccount", code: "invalid_bank_account" },
  ]);
  expect((await execute(db, actor, previewInvoiceImport, input)).blockers).toEqual([]);
  const original = await execute(db, writer, importInvoice, input);
  expect(invoiceBankAccount(original)).toBe(historical);
  expect(await execute(db, writer, importInvoice, input)).toEqual(original);
  const id = input.id;
  const preview = await execute(db, actor, previewInvoiceCorrection, {
    organizationId,
    id,
    version: original.version,
    invoice: { ...values, note: "Updated note" },
  });
  expect(preview.blockers).toEqual([]);
  // A later edit must not use the historical exception for a different destination.
  const unlisted = "123457/0300";
  for (const edit of [
    { ...values, bankAccountOverride: unlisted },
    {
      ...values,
      supplier: {
        ...values.supplier,
        fields: { ...values.supplier.fields, bankAccount: unlisted },
      },
    },
  ]) {
    await expect(execute(db, actor, correctInvoice, write(edit, id, 1))).rejects.toMatchObject(
      conflict
    );
  }
  const corrected = await execute(db, actor, correctInvoiceBilling, {
    organizationId,
    id,
    version: 1,
    requestId: randomUUID(),
    supplier: { city: "Město" },
  });
  expect(invoiceBankAccount(corrected)).toBe(historical);
  expect(await execute(db, actor, readInvoice, { organizationId, id, version: 1 })).toMatchObject({
    invoice: original,
  });
  expect(await execute(db, actor, listInvoiceBankAccounts, { organizationId })).toEqual({
    bankAccount: settings.bankAccount,
    additionalBankAccounts: [],
  });
  expect(
    (await execute(db, actor, prepareInvoice, { organizationId })).supplier.fields.bankAccount
  ).toBe(settings.bankAccount);
});

it("checks import totals, links and account syntax, preserving VS defaults and blocking duplicates even during concurrent writes", async () => {
  const { actor, organizationId, invoice, other } = await example();
  const foreign = await execute(db, actor, createCustomer, { organizationId: other, name: "Jiný" });
  const request = {
    ...write(invoice),
    number: "FB20250001",
    externalId: "0001",
    source: "archivace",
  };
  for (const fields of [
    { number: undefined },
    { number: "=12" },
    { numbering: "automatic" },
    { variableSymbol: "FB2025" },
    { variableSymbol: "01234567890" },
    { expectedGrossHalere: 100 },
    { version: 1 },
    { tags: [{ name: "A" }, { name: "a" }] },
    {
      invoice: {
        ...invoice,
        supplier: {
          ...invoice.supplier,
          fields: { ...invoice.supplier.fields, bankAccount: "999999/01" },
        },
      },
    },
  ]) {
    await expect(
      execute(db, actor, importInvoice, { ...request, ...fields })
    ).rejects.toMatchObject(invalid);
  }
  await expect(
    execute(db, actor, importInvoice, {
      ...request,
      invoice: { ...invoice, customer: { ...invoice.customer, sourceId: foreign.id } },
    })
  ).rejects.toMatchObject(missing);
  await expect(
    execute(db, actor, importInvoice, {
      ...request,
      invoice: { ...invoice, customer: { ...invoice.customer, sourceVersion: 1000 } },
    })
  ).rejects.toMatchObject(conflict);
  expect((await execute(db, actor, listInvoices, { organizationId })).total).toBe(0);
  const saved = await execute(db, actor, importInvoice, request);
  expect(saved.variableSymbol).toBeNull();
  for (const fields of [{ number: "FB20250004" }, { externalId: "0002" }]) {
    await expect(
      execute(db, actor, importInvoice, { ...request, ...write(invoice), ...fields })
    ).rejects.toMatchObject({ code: "duplicate" });
  }
  const results = await Promise.allSettled(
    ["0003", "0004"].map((externalId) =>
      execute(db, actor, importInvoice, {
        ...request,
        ...write(invoice),
        externalId,
        number: "FB20250008",
      })
    )
  );
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.find((result) => result.status === "rejected")).toMatchObject({
    reason: { code: "duplicate" },
  });
  const auto = await execute(db, actor, importInvoice, {
    ...write(invoice),
    source: "migrace",
    externalId: request.externalId,
    numbering: "automatic",
    variableSymbol: "00009",
  });
  expect(auto).toMatchObject({
    number: invoice.issueDate.slice(0, 4) + "-007",
    variableSymbol: "00009",
    importedFrom: { numbering: "automatic" },
  });
  expect((await execute(db, actor, listInvoices, { organizationId })).total).toBe(3);
});

it("swaps invoice numbers atomically, retaining paid amounts, search and the old issued versions", async () => {
  const profile = await example();
  const { actor, organizationId, invoice } = profile;
  const a = await execute(db, actor, issueInvoice, write(invoice));
  const b = await execute(db, actor, issueInvoice, write(invoice));
  const key = { organizationId, id: a.id };
  await execute(db, actor, recordInvoicePayment, {
    ...key,
    version: 1,
    paymentVersion: 0,
    requestId: randomUUID(),
    amountHalere: 5350,
    paidOn: invoice.issueDate,
    method: "bank",
    note: "Záloha",
  });
  const payments = await execute(db, actor, listInvoicePayments, key);
  const changes = [
    { id: a.id, number: b.number!, variableSymbol: "0000381234" },
    { id: b.id, number: a.number!, variableSymbol: null },
  ];
  const input = { organizationId, changes };
  const agent = await delegateGrant(profile, ["invoice:read", "invoice:corrections:write"]);
  const preview = await execute(db, agent, previewInvoiceRenumbering, input);
  expect(preview.items).toMatchObject([
    {
      id: a.id,
      number: a.number,
      variableSymbol: a.variableSymbol,
      newNumber: b.number,
      excluded: null,
    },
    { id: b.id, number: b.number, newNumber: a.number, newVariableSymbol: null, excluded: null },
  ]);
  const approved = { ...input, approval: preview.approval! };
  const results = await Promise.allSettled([
    execute(db, agent, applyInvoiceRenumbering, approved),
    execute(db, agent, applyInvoiceRenumbering, approved),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toEqual([
    { status: "fulfilled", value: { updated: 2 } },
  ]);
  expect(results.find((result) => result.status === "rejected")?.reason).toMatchObject(conflict);
  const current = await execute(db, actor, readInvoice, key);
  expect(current.invoice).toEqual({
    ...a,
    number: b.number,
    variableSymbol: "0000381234",
    version: 2,
    updatedAt: expect.any(String),
  });
  expect(current.events[0]).toMatchObject({
    type: "corrected",
    changes: [
      { field: "number", before: a.number, after: b.number },
      { field: "variableSymbol", before: a.variableSymbol, after: "0000381234" },
    ],
  });
  expect((await execute(db, actor, readInvoice, { ...key, version: 1 })).invoice).toEqual(a);
  expect(await execute(db, actor, listInvoicePayments, key)).toEqual({ ...payments, version: 2 });
  const search = (search: string) => execute(db, actor, listInvoices, { organizationId, search });
  expect((await search("0000381234")).items).toMatchObject([{ id: a.id }]);
  expect((await search(a.number!)).items).toMatchObject([{ id: b.id, variableSymbol: null }]);
  expect((await search(b.variableSymbol!)).items).toHaveLength(0);
  expect((await execute(db, actor, readSupplierSettings, { organizationId })).nextNumber).toBe(9);
});

it("loads an approved revision even if a newer correction commits between the two worker reads", async () => {
  const { actor, organizationId, invoice } = await example();
  const first = await execute(db, actor, issueInvoice, write(invoice));
  const key = { organizationId, id: first.id };
  const renumber = async (number: string) => {
    const changes = [{ id: first.id, number }];
    const { approval } = await execute(db, actor, previewInvoiceRenumbering, {
      organizationId,
      changes,
    });
    await execute(db, actor, applyInvoiceRenumbering, { organizationId, changes, approval });
  };
  await renumber("NEW-1");
  await db.transaction(
    async (snapshot) => {
      // Pin the first SELECT to v2 and let the correction history query see v3.
      await snapshot.execute(sql`select 1`);
      await renumber("NEW-2");
      let queries = 0;
      const reader = {
        get select() {
          return ++queries === 1 ? snapshot.select.bind(snapshot) : db.select.bind(db);
        },
      };
      expect(await getIssuedRevision(reader, { ...key, version: 1 })).toEqual(first);
    },
    { isolationLevel: "repeatable read" }
  );
});

it("reserves new series suffixes, keeps old reservations and treats duplicate symbols separately", async () => {
  const { actor, organizationId, invoice } = await example();
  const a = await execute(db, actor, issueInvoice, write(invoice));
  const b = await execute(db, actor, issueInvoice, write(invoice));
  const year = invoice.issueDate.slice(0, 4);
  const first = {
    organizationId,
    changes: [
      { id: a.id, number: year + "-028", variableSymbol: b.variableSymbol },
      { id: b.id, number: "FB20250001" },
    ],
  };
  const preview = await execute(db, actor, previewInvoiceRenumbering, first);
  expect(preview.items.map((row) => row.duplicateSymbol)).toEqual([true, true]);
  await execute(db, actor, applyInvoiceRenumbering, { ...first, approval: preview.approval! });
  expect((await execute(db, actor, issueInvoice, write(invoice))).number).toBe(year + "-029");
  const second = {
    organizationId,
    changes: [
      { id: a.id, variableSymbol: null },
      { id: b.id, number: "FB20250001" },
    ],
  };
  const next = await execute(db, actor, previewInvoiceRenumbering, second);
  expect(next.items.map((row) => row.excluded)).toEqual([null, "unchanged"]);
  expect(
    await execute(db, actor, applyInvoiceRenumbering, { ...second, approval: next.approval! })
  ).toEqual({ updated: 1 });
  const audit = await db
    .select()
    .from(operationEvent)
    .where(
      and(
        eq(operationEvent.organizationId, organizationId),
        eq(operationEvent.operation, applyInvoiceRenumbering.name)
      )
    );
  expect(audit.map(({ recordId }) => recordId).sort()).toEqual([a.id, b.id, a.id].sort());
  const key = { organizationId, id: a.id };
  expect((await execute(db, actor, readInvoice, key)).invoice).toMatchObject({
    version: 3,
    number: year + "-028",
    variableSymbol: null,
  });
  expect((await execute(db, actor, readInvoice, { ...key, version: 1 })).invoice).toEqual(a);
  await db
    .update(invoiceChange)
    .set({ previousInvoice: { ...a, number: "WRONG" } })
    .where(and(eq(invoiceChange.invoiceId, a.id), eq(invoiceChange.version, 2)));
  await expect(execute(db, actor, readInvoice, { ...key, version: 1 })).rejects.toMatchObject(
    missing
  );
  await expect(execute(db, actor, readInvoiceForPdf, { ...key, version: 1 })).rejects.toMatchObject(
    missing
  );
});

it("checks duplicate destinations, grants, the exact review and locks before any numbering write", async () => {
  const profile = await example();
  const { actor, organizationId, invoice, other } = profile;
  const a = await execute(db, actor, issueInvoice, write(invoice));
  const b = await execute(db, actor, issueInvoice, write(invoice));
  const draft = await execute(db, actor, saveInvoiceDraft, write(invoice));
  const preview = (changes: unknown) =>
    execute(db, actor, previewInvoiceRenumbering, { organizationId, changes });
  const changes = [
    { id: a.id, number: "20210021" },
    { id: b.id, number: "FB20250001" },
  ];
  for (const invalidChanges of [
    [],
    [changes[0], changes[0]],
    [{ id: a.id }],
    [{ id: a.id, number: " " }],
    [{ id: a.id, variableSymbol: "12345678901" }],
    [{ id: a.id, variableSymbol: 123 }],
    [{ id: a.id, number: "1\n2" }],
    [{ id: a.id, variableSymbol: "a" }],
  ]) {
    await expect(preview(invalidChanges)).rejects.toMatchObject(invalid);
  }
  await expect(preview([{ id: draft.id, number: "01" }])).rejects.toMatchObject(missing);
  await expect(
    execute(db, actor, previewInvoiceRenumbering, { organizationId: other, changes })
  ).rejects.toMatchObject(missing);
  const taken = await preview([{ id: a.id, number: b.number }]);
  expect(taken).toMatchObject({ approval: null, items: [{ excluded: "duplicate" }] });
  expect(
    await preview([
      { id: a.id, number: "SAME" },
      { id: b.id, number: "SAME" },
    ])
  ).toMatchObject({
    approval: null,
    items: [{ excluded: "duplicate" }, { excluded: "duplicate" }],
  });
  const approval = (await preview(changes)).approval!;
  const input = { organizationId, changes, approval };
  for (const scopes of [["invoice:read"], ["invoice:corrections:write"]]) {
    const agent = await delegateGrant(profile, scopes);
    await expect(execute(db, agent, applyInvoiceRenumbering, input)).rejects.toMatchObject(denied);
  }
  await expect(
    execute(db, actor, applyInvoiceRenumbering, { ...input, changes: [changes[0]] })
  ).rejects.toMatchObject(conflict);
  const lock = (locked: boolean) =>
    execute(db, actor, setInvoiceLock, {
      organizationId,
      id: b.id,
      version: 1,
      lockVersion: locked ? 0 : 1,
      locked,
      requestId: randomUUID(),
    });
  await lock(true);
  expect((await preview(changes)).items[1].excluded).toBe("locked");
  await lock(false);
  await expect(execute(db, actor, applyInvoiceRenumbering, input)).rejects.toMatchObject(conflict);
  const fresh = (await preview(changes)).approval!;
  await execute(db, actor, importInvoice, {
    ...write(invoice),
    number: "FB20250001",
    source: "archivace",
    externalId: "124",
  });
  await expect(
    execute(db, actor, applyInvoiceRenumbering, { ...input, approval: fresh })
  ).rejects.toMatchObject(conflict);
  expect((await execute(db, actor, readInvoice, { organizationId, id: a.id })).invoice).toEqual(a);
  expect((await execute(db, actor, readInvoice, { organizationId, id: b.id })).invoice).toEqual(b);
});

it("rejects new accounts with invalid checksums without rewriting existing profile data", async () => {
  const { actor, settings } = await example();
  for (const change of [
    { bankAccount: "123458/0710" },
    { additionalBankAccounts: ["123457/0000"] },
  ]) {
    await expect(
      execute(db, actor, updateSupplierSettings, { ...settings, ...change })
    ).rejects.toMatchObject({
      code: "invalid_input",
      issues: [{ code: "invalid_bank_account" }],
    });
  }
  expect(
    (await execute(db, actor, readSupplierSettings, { organizationId: settings.organizationId }))
      .bankAccount
  ).toBe(settings.bankAccount);
});

it("checks ISDOC text at issuance, import, and correction without consuming a number", async () => {
  const { actor, invoice } = await example();
  const invalid = "A\u0001B";
  const request = write({ ...invoice, note: invalid });
  const expected = {
    code: "invalid_input",
    issues: [{ field: "invoice.note", code: "invalid_xml_character" }],
  };
  const { requestId: _, ...preview } = request;
  expect((await execute(db, actor, previewInvoice, preview)).blockers).toEqual(expected.issues);
  const draft = await execute(db, actor, saveInvoiceDraft, request);
  await expect(
    execute(db, actor, issueInvoice, write(request.invoice, draft.id, draft.version))
  ).rejects.toMatchObject(expected);
  await expect(
    execute(db, actor, importInvoice, {
      ...write(request.invoice),
      number: "HIST-120",
      source: "archivace",
      externalId: "A123",
    })
  ).rejects.toMatchObject(expected);
  const issued = await execute(
    db,
    actor,
    issueInvoice,
    write({ ...invoice, note: "České znaky & 🪙\nŘádek 2" }, draft.id, draft.version)
  );
  expect(issued.number).toMatch(/-007$/);
  await expect(
    execute(
      db,
      actor,
      correctInvoice,
      write(
        { ...invoice, items: invoice.items.map((item) => ({ ...item, description: invalid })) },
        issued.id,
        issued.version
      )
    )
  ).rejects.toMatchObject({
    code: "invalid_input",
    issues: [{ field: "invoice.items.0.description", code: "invalid_xml_character" }],
  });
});

it("enforces the profile of an invoice customer even on direct database writes", async () => {
  const { actor, organizationId, other, invoice } = await example();
  const foreign = await execute(db, actor, createCustomer, {
    organizationId: other,
    name: "Jiný profil",
  });
  const issued = await execute(db, actor, issueInvoice, write(invoice));
  await expect(
    db
      .update(invoices)
      .set({ customerId: foreign.id })
      .where(and(eq(invoices.organizationId, organizationId), eq(invoices.id, issued.id)))
  ).rejects.toMatchObject({ cause: { code: "23503", constraint: "invoice_profile_customer_fk" } });
});

it("can read a legacy account and edit unrelated settings but cannot use it for new transfers", async () => {
  const { actor, organizationId, invoice } = await example();
  const invalidAccount = "123458/0710";
  await db
    .update(supplierSettings)
    .set({ bankAccount: invalidAccount })
    .where(eq(supplierSettings.organizationId, organizationId));
  const saved = await execute(db, actor, readSupplierSettings, { organizationId });
  const edited = await execute(db, actor, updateSupplierSettings, { ...saved, defaultUnit: "hod" });
  expect(edited.bankAccount).toBe(invalidAccount);
  const draft = { ...invoice, supplier: copySupplier(organizationId, edited) };
  const preview = await execute(db, actor, previewInvoice, {
    organizationId,
    id: randomUUID(),
    version: 0,
    invoice: draft,
  });
  expect(preview.blockers).toEqual([
    { field: "invoice.supplier.fields.bankAccount", code: "invalid_bank_account" },
  ]);
  await expect(execute(db, actor, issueInvoice, write(draft))).rejects.toMatchObject({
    code: "invalid_input",
    issues: [{ field: "invoice.supplier.fields.bankAccount", code: "invalid_bank_account" }],
  });
  const cash = await execute(db, actor, issueInvoice, write({ ...draft, paymentMethod: "cash" }));
  expect(cash.number).toMatch(/-007$/);
});
