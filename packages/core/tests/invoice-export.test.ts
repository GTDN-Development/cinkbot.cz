import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { member, operationEvent } from "@cinkbot/db";
import { previewAccountingExport, recordAccountingExport } from "../src/accounting-operations.ts";
import { createCustomer, updateCustomer } from "../src/directory-operations.ts";
import {
  correctInvoice,
  deleteInvoiceDraft,
  exportInvoices,
  issueInvoice,
  listInvoices,
  prepareInvoice,
  readInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { recordInvoicePayment, reverseInvoicePayment } from "../src/invoice-payment-operations.ts";
import {
  assignInvoiceTag,
  deleteInvoiceTag,
  listInvoiceTags,
  saveInvoiceTag,
  updateInvoiceTags,
} from "../src/invoice-tag-operations.ts";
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

it("filters by tag without multiplying totals or revising historical documents", async () => {
  const profile = await example();
  const { actor, organizationId, period, write, issue } = profile;
  const writer = await delegateGrant(profile, ["invoice:write"]);
  const reader = await delegateGrant(profile, ["invoice:read"]);
  const first = await issue();
  await issue();
  const draft = await execute(db, actor, saveInvoiceDraft, write());
  const origin = { name: "Archivace", color: "#1178aa" };
  const history = { name: "Přehled", color: "#226622" };
  const ids = [first.id.toUpperCase(), draft.id];
  const batch = { organizationId, ids, add: [origin] };
  await expect(execute(db, reader, updateInvoiceTags, batch)).rejects.toMatchObject(denied);
  const writes = await Promise.all([
    execute(db, writer, updateInvoiceTags, batch),
    execute(db, writer, updateInvoiceTags, batch),
  ]);
  expect(writes.map((row) => row.updated).sort()).toEqual([0, 2]);
  const events = await db
    .select()
    .from(operationEvent)
    .where(eq(operationEvent.grantId, writer.oauth.grantId));
  // The repeated call succeeded without changing either invoice.
  expect(events.map(({ recordId }) => recordId).sort()).toEqual([first.id, draft.id, null].sort());
  const filtered = { ...period, tag: "  archivace " };
  const before = await execute(db, reader, exportInvoices, filtered);
  expect(before).toMatchObject({
    total: 1,
    grossHalere: "10001",
    items: [{ id: first.id, tags: [origin] }],
  });
  await execute(db, actor, updateInvoiceTags, {
    organizationId,
    ids: [first.id],
    add: [{ name: "archivace", color: "#aa1122" }, history],
  });
  const key = { organizationId, id: first.id };
  const detail = await execute(db, reader, readInvoice, key);
  expect(detail.invoice).toEqual(first);
  expect(detail.tags).toEqual([origin, history]);
  expect((await execute(db, reader, listInvoiceTags, { organizationId })).tags).toEqual(
    detail.tags
  );
  const list = await execute(db, reader, listInvoices, { organizationId, tag: "ARCHIVACE" });
  expect(list).toMatchObject({ total: 2, issuedCount: 1, draftCount: 1 });
  const normalized = await execute(db, reader, listInvoices, {
    organizationId,
    tag: "PŘEHLED".normalize("NFD"),
    search: "pekarna",
  });
  expect(normalized).toMatchObject({ total: 1, items: [{ id: first.id, tags: detail.tags }] });
  await expect(
    execute(db, actor, exportInvoices, { ...filtered, snapshot: before.snapshot })
  ).rejects.toMatchObject(conflict);
  const preview = await execute(db, actor, previewAccountingExport, filtered);
  expect(preview).toMatchObject({ total: 1, grossHalere: "10001", comparison: null });
  await expect(
    execute(db, actor, recordAccountingExport, { ...filtered, snapshot: preview.snapshot })
  ).rejects.toMatchObject({ code: "invalid_input" });

  const change = {
    organizationId,
    ids: [first.id],
    add: [{ name: "Migrace" }],
    remove: ["Archivace", "přehled"],
  };
  expect(await execute(db, writer, updateInvoiceTags, change)).toEqual({ updated: 1 });
  expect(await execute(db, writer, updateInvoiceTags, change)).toEqual({ updated: 0 });
  expect((await execute(db, reader, listInvoiceTags, { organizationId })).unused).toEqual([
    history.name,
  ]);
  await execute(db, actor, deleteInvoiceDraft, {
    organizationId,
    id: draft.id,
    version: draft.version,
  });
  expect(await execute(db, reader, listInvoiceTags, { organizationId })).toEqual({
    tags: [origin, { name: "Migrace", color: "#64748b" }, history],
    unused: [origin.name, history.name],
  });
  expect((await execute(db, reader, exportInvoices, filtered)).total).toBe(0);
});

it("creates reusable tags and only deletes unused tags matching the reviewed profile values", async () => {
  const profile = await fixture();
  const { actor, organizationId, other } = profile;
  const reader = await delegateGrant(profile, ["invoice:read"]);
  const writer = await delegateGrant(profile, ["invoice:write"]);
  const editor = await delegateGrant(profile, ["invoice:read", "invoice:write"]);
  const tag = { name: "Přehled", color: "#AABBcc" };
  const input = { organizationId, tag };
  const list = () => execute(db, reader, listInvoiceTags, { organizationId });
  for (const limited of [reader, writer]) {
    await expect(execute(db, limited, saveInvoiceTag, input)).rejects.toMatchObject(denied);
    await expect(execute(db, limited, deleteInvoiceTag, input)).rejects.toMatchObject(denied);
  }
  await expect(
    execute(db, actor, saveInvoiceTag, {
      organizationId,
      tag: { name: "X", color: "red" },
    })
  ).rejects.toMatchObject({ code: "invalid_input" });
  expect(
    await execute(db, editor, saveInvoiceTag, {
      organizationId,
      tag: { ...tag, name: "  Přehled ".normalize("NFD") },
    })
  ).toEqual(tag);
  expect(await list()).toEqual({ tags: [tag], unused: [tag.name] });
  const renamed = { ...tag, name: "PŘEHLED" };
  await expect(
    execute(db, actor, saveInvoiceTag, { organizationId, tag: renamed })
  ).rejects.toMatchObject({ code: "duplicate" });
  await execute(db, actor, saveInvoiceTag, { organizationId: other, tag });
  await execute(db, editor, saveInvoiceTag, { organizationId, tag: renamed, previous: tag });
  await expect(execute(db, editor, deleteInvoiceTag, input)).rejects.toMatchObject(conflict);
  expect(await list()).toEqual({ tags: [renamed], unused: [renamed.name] });
  expect(await execute(db, editor, deleteInvoiceTag, { organizationId, tag: renamed })).toEqual({
    deleted: true,
  });
  expect(await list()).toEqual({ tags: [], unused: [] });
  expect(await execute(db, actor, listInvoiceTags, { organizationId: other })).toEqual({
    tags: [tag],
    unused: [tag.name],
  });
});

it("applies only the exact tag picked and rolls back a failed create with its assignments", async () => {
  const profile = await example();
  const { actor, organizationId, issue, write } = profile;
  const issued = await issue();
  const draft = await execute(db, actor, saveInvoiceDraft, write());
  const ids = [issued.id.toUpperCase(), draft.id];
  const tag = { name: "Dílna", color: "#112233" };
  const input = { organizationId, ids, tag, action: "create" };
  const list = () => execute(db, actor, listInvoiceTags, { organizationId });
  const assign = (action: "create" | "add" | "remove", selected = tag) =>
    execute(db, actor, assignInvoiceTag, { ...input, action, tag: selected });
  for (const scope of ["invoice:read", "invoice:write"]) {
    const limited = await delegateGrant(profile, [scope]);
    await expect(execute(db, limited, assignInvoiceTag, input)).rejects.toMatchObject(denied);
  }
  await expect(
    execute(db, actor, assignInvoiceTag, { ...input, ids: [...ids, randomUUID()] })
  ).rejects.toMatchObject({ code: "not_found" });
  expect(await list()).toEqual({ tags: [], unused: [] });
  await expect(assign("add")).rejects.toMatchObject(conflict);
  const race = await Promise.allSettled([assign("create"), assign("create")]);
  expect(race.find((result) => result.status === "fulfilled")?.value).toEqual({ updated: 2 });
  expect(race.find((result) => result.status === "rejected")?.reason).toMatchObject({
    code: "duplicate",
  });
  expect(await assign("add")).toEqual({ updated: 0 });
  await expect(assign("create", { ...tag, name: "DÍLNA" })).rejects.toMatchObject({
    code: "duplicate",
  });
  let current = tag;
  for (const next of [
    { ...tag, color: "#334455" },
    { name: "DÍLNA", color: "#334455" },
    { name: "Sklad", color: "#334455" },
  ]) {
    await execute(db, actor, saveInvoiceTag, { organizationId, tag: next, previous: current });
    for (const action of ["add", "remove"] as const)
      await expect(assign(action, current)).rejects.toMatchObject(conflict);
    expect(await list()).toEqual({ tags: [next], unused: [] });
    current = next;
  }
  expect(await assign("remove", current)).toEqual({ updated: 2 });
  expect(await assign("add", current)).toEqual({ updated: 2 });
  expect(await assign("remove", current)).toEqual({ updated: 2 });
  await execute(db, actor, deleteInvoiceTag, { organizationId, tag: current });
  await expect(assign("add", current)).rejects.toMatchObject(conflict);
  expect(await list()).toEqual({ tags: [], unused: [] });
});

it("moves every link atomically without merging tags, revising invoices or overwriting concurrent edits", async () => {
  const { actor, organizationId, issue, write, period } = await example();
  const original = await issue();
  const draft = await execute(db, actor, saveInvoiceDraft, write());
  const tag = { name: "Původní", color: "#64748b" };
  const another = { name: "Jiný", color: "#112233" };
  const ids = [original.id, draft.id];
  await execute(db, actor, updateInvoiceTags, { organizationId, ids, add: [tag, another] });
  const before = await execute(db, actor, exportInvoices, period);
  const save = (next: typeof tag, previous = tag) =>
    execute(db, actor, saveInvoiceTag, { organizationId, tag: next, previous });
  await expect(execute(db, actor, deleteInvoiceTag, { organizationId, tag })).rejects.toMatchObject(
    conflict
  );
  await expect(save({ ...tag, name: " JINÝ " })).rejects.toMatchObject({ code: "duplicate" });
  expect(await execute(db, actor, listInvoices, { organizationId, tag: tag.name })).toMatchObject({
    total: 2,
  });
  const results = await Promise.allSettled([
    save({ ...tag, color: "#111111" }),
    save({ ...tag, color: "#222222" }),
  ]);
  const changed = results.find((result) => result.status === "fulfilled");
  expect(results.find((result) => result.status === "rejected")?.reason).toMatchObject(conflict);
  expect(changed).toBeDefined();
  const renamed = { name: "Nový", color: "#445566" };
  await expect(save(renamed)).rejects.toMatchObject(conflict);
  await save(renamed, changed!.value);
  await expect(save(tag)).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, listInvoiceTags, { organizationId })).toEqual({
    tags: [another, renamed],
    unused: [],
  });
  for (const invoice of [original, draft]) {
    const detail = await execute(db, actor, readInvoice, { organizationId, id: invoice.id });
    expect(detail.tags).toEqual([another, renamed]);
    expect(detail.invoice).toEqual(invoice);
  }
  expect(await execute(db, actor, listInvoices, { organizationId, tag: tag.name })).toMatchObject({
    total: 0,
  });
  expect(
    await execute(db, actor, listInvoices, { organizationId, tag: renamed.name })
  ).toMatchObject({ total: 2, issuedCount: 1, draftCount: 1 });
  await expect(
    execute(db, actor, exportInvoices, { ...period, snapshot: before.snapshot })
  ).rejects.toMatchObject(conflict);
  await execute(db, actor, updateInvoiceTags, { organizationId, ids, remove: [renamed.name] });
  await execute(db, actor, deleteInvoiceTag, { organizationId, tag: renamed });
  expect(await execute(db, actor, listInvoiceTags, { organizationId })).toEqual({
    tags: [another],
    unused: [],
  });
});

it("keeps a custom HEX distinct from an adaptive preset on reads, exports and reviewed writes", async () => {
  const { actor, organizationId, issue, period } = await example();
  const { id } = await issue();
  const batch = { organizationId, ids: [id] };
  const fixed = { name: "Tisk", color: "#000000" };
  const preset = { ...fixed, paletteKey: "mono" };
  const list = async () => (await execute(db, actor, listInvoiceTags, { organizationId })).tags;
  await execute(db, actor, updateInvoiceTags, {
    ...batch,
    add: [{ name: fixed.name, paletteKey: "mono" }],
  });
  expect(await list()).toStrictEqual([preset]);
  expect((await execute(db, actor, readInvoice, { organizationId, id })).tags).toStrictEqual([
    preset,
  ]);
  expect((await execute(db, actor, exportInvoices, period)).items[0]!.tags).toStrictEqual([preset]);
  await expect(
    execute(db, actor, assignInvoiceTag, { ...batch, tag: fixed, action: "remove" })
  ).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, saveInvoiceTag, { organizationId, previous: fixed, tag: fixed })
  ).rejects.toMatchObject(conflict);
  await execute(db, actor, saveInvoiceTag, { organizationId, previous: preset, tag: fixed });
  expect(await list()).toStrictEqual([fixed]);
  expect((await execute(db, actor, readInvoice, { organizationId, id })).tags).toStrictEqual([
    fixed,
  ]);
  await execute(db, actor, updateInvoiceTags, { ...batch, remove: [fixed.name] });
  await expect(
    execute(db, actor, deleteInvoiceTag, { organizationId, tag: preset })
  ).rejects.toMatchObject(conflict);
  await execute(db, actor, saveInvoiceTag, { organizationId, previous: fixed, tag: preset });
  expect(await list()).toStrictEqual([preset]);
});

it("validates the entire tag change and keeps assignments within one profile", async () => {
  const { actor, organizationId, other, issue } = await example();
  const first = await issue();
  const next = await issue();
  const ids = [first.id];
  const run = (input: unknown) => execute(db, actor, updateInvoiceTags, input);
  for (const payload of [
    { add: [] },
    { add: [{ name: " " }] },
    { add: [{ name: "a", color: "red" }] },
    { add: [{ name: "a", paletteKey: "unknown" }] },
    { add: [{ name: "a", paletteKey: "mono", color: "#abcdef" }] },
    { add: [{ name: "a" }, { name: "A" }] },
    { add: [{ name: "a" }], remove: [" A "] },
    { ids: [first.id, first.id.toUpperCase()], remove: ["X"] },
  ])
    await expect(run({ organizationId, ids, ...payload })).rejects.toMatchObject({
      code: "invalid_input",
    });
  const tag = { name: "Test" };
  await expect(run({ organizationId: other, ids, add: [tag] })).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(
    run({ organizationId, ids: [first.id, randomUUID()], add: [tag] })
  ).rejects.toMatchObject({ code: "not_found" });
  const add = Array.from({ length: 20 }, (_, i) => ({ name: "Test " + i }));
  await run({ organizationId, ids, add });
  await expect(run({ organizationId, ids: [first.id, next.id], add: [tag] })).rejects.toMatchObject(
    { code: "invalid_input" }
  );
  expect((await execute(db, actor, readInvoice, { organizationId, id: next.id })).tags).toEqual([]);
  expect((await execute(db, actor, listInvoiceTags, { organizationId })).tags).toHaveLength(20);
  expect((await execute(db, actor, listInvoiceTags, { organizationId: other })).tags).toEqual([]);
});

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

it("exports only reviewed revisions across pages and rejects partial matches before pagination", async () => {
  const { actor, organizationId, period, issue, write } = await example();
  const first = await issue();
  const last = await issue({ issueDate: period.to });
  const ignored = await issue();
  const draft = await execute(db, actor, saveInvoiceDraft, write());
  const foreign = await (await example()).issue();
  const ref = ({ id, version }: { id: string; version: number }) => ({ id, version });
  const selected = [ref(last), ref(first)];
  const input = { ...period, selected, limit: 1 };
  const page = await execute(db, actor, exportInvoices, input);
  expect(page).toMatchObject({ total: 2, grossHalere: "20002", items: [ref(first)] });
  const more = {
    ...input,
    snapshot: page.snapshot,
    offset: 1,
    selected: [{ ...ref(first), id: first.id.toUpperCase() }, ref(last)],
  };
  await execute(db, actor, correctInvoice, {
    ...write({ note: "Outside the selection" }),
    ...ref(ignored),
  });
  expect(await execute(db, actor, exportInvoices, more)).toMatchObject({
    total: 2,
    snapshot: page.snapshot,
    items: [ref(last)],
  });
  await execute(db, actor, updateInvoiceTags, {
    organizationId,
    ids: [first.id],
    add: [{ name: "One" }],
  });
  await expect(execute(db, actor, exportInvoices, more)).rejects.toMatchObject(conflict);
  for (const patch of [
    { selected: [ref(first), ref(draft)] },
    { selected: [ref(first), ref(foreign)] },
    { selected: [ref(first), { id: randomUUID(), version: 1 }] },
    { to: period.from },
    { status: "paid" },
    { tag: "One" },
    { search: "No matches" },
  ]) {
    await expect(execute(db, actor, exportInvoices, { ...input, ...patch })).rejects.toMatchObject(
      conflict
    );
  }
  const revised = await execute(db, actor, correctInvoice, {
    ...write({ issueDate: period.to, note: "Revised" }),
    ...ref(last),
  });
  // The unpaged summary must check the version for each corresponding ID.
  await expect(execute(db, actor, exportInvoices, input)).rejects.toMatchObject(conflict);
  await expect(execute(db, actor, previewAccountingExport, input)).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, exportInvoices, {
      ...input,
      selected: [{ id: first.id, version: revised.version }, ref(last)],
    })
  ).rejects.toMatchObject(conflict);
  expect(
    await execute(db, actor, exportInvoices, {
      ...period,
      selected: [ref(first), ref(revised)],
      search: "PEKARNA",
      status: "unpaid",
    })
  ).toMatchObject({ total: 2, items: [ref(first), ref(revised)] });
});

it("only lets the app record a complete export for the team's comparison", async () => {
  const profile = await example();
  const { actor, memberId, period, issue } = profile;
  await issue();
  const reader = await delegateGrant(profile, ["invoice:read"]);
  const { snapshot } = await execute(db, reader, exportInvoices, period);
  const receipt = { ...period, snapshot };
  for (const agent of [
    reader,
    { ...reader, surface: "rest" as const },
    { ...actor, surface: "webmcp" as const },
  ]) {
    await expect(execute(db, agent, recordAccountingExport, receipt)).rejects.toMatchObject(denied);
  }
  expect((await execute(db, reader, previewAccountingExport, period)).comparison).toBeNull();
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  await execute(db, actor, recordAccountingExport, receipt);
  expect((await execute(db, reader, previewAccountingExport, period)).comparison?.total).toBe(0);
});

it("keeps explicit selections out of the accounting baseline even when they cover a whole period", async () => {
  const { actor, period, issue } = await example();
  const { id, version } = await issue();
  const initial = await execute(db, actor, previewAccountingExport, period);
  await execute(db, actor, recordAccountingExport, { ...period, snapshot: initial.snapshot });
  const full = await execute(db, actor, previewAccountingExport, period);
  expect(full.comparison?.changes).toEqual([]);
  const input = { ...period, selected: [{ id, version }] };
  const selection = await execute(db, actor, previewAccountingExport, input);
  expect(selection).toMatchObject({ total: 1, comparison: null });
  expect(selection.snapshot).not.toEqual(full.snapshot);
  await expect(
    execute(db, actor, recordAccountingExport, {
      ...input,
      snapshot: selection.snapshot,
    })
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    execute(db, actor, recordAccountingExport, {
      ...period,
      snapshot: selection.snapshot,
    })
  ).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, previewAccountingExport, period)).toEqual(full);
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
  const selected = Array.from({ length: 100 }, () => ({ id: randomUUID(), version: 1 }));
  const [first] = selected;
  expect(invoiceExportInput.parse({ ...period, selected }).selected).toEqual(selected);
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
    { selected: [] },
    { selected: [...selected, { id: randomUUID(), version: 1 }] },
    { selected: [first, { id: first.id.toUpperCase(), version: 2 }] },
    { selected: [{ id: first.id }] },
    { selected: [{ ...first, version: 0 }] },
    { selected: [{ ...first, id: "invalid" }] },
    { selected: [{ ...first, number: "unreviewed" }] },
  ]) {
    expect(invoiceExportInput.safeParse({ ...period, ...patch }).success).toBe(false);
  }
});
