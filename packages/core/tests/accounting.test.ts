import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { member, operationEvent } from "@cinkbot/db";
import {
  previewAccountingExport,
  readAccountingSettings,
  recordAccountingExport,
  updateAccountingSettings,
} from "../src/accounting-operations.ts";
import { bulkPageSize } from "../src/accounting.ts";
import { applyBulkCorrections, previewBulkCorrections } from "../src/bulk-corrections.ts";
import { createCustomer } from "../src/directory-operations.ts";
import { prepareInvoiceCopy } from "../src/invoice-copy.ts";
import {
  correctInvoice,
  correctInvoiceBilling,
  importInvoice,
  issueCreditNote,
  issueInvoice,
  prepareInvoice,
  readInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { recordInvoicePayment, reverseInvoicePayment } from "../src/invoice-payment-operations.ts";
import { setInvoiceLock } from "../src/invoice-review-operations.ts";
import { updateInvoiceTags } from "../src/invoice-tag-operations.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { applyInvoiceRenumbering, previewInvoiceRenumbering } from "../src/renumber-operations.ts";
import {
  readBillingProfile,
  patchBillingProfile,
  readSupplierSettings,
  updateSupplierSettings,
} from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const conflict = { code: "conflict" };
const invalid = { code: "invalid_input" };
const denied = { code: "access_denied" };

async function example() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Původní firma"),
    ico: "01234567",
    street: "Původní 12",
    postalCode: "397 01",
    city: "Písek",
    bankAccount: "1234570/0100",
    defaultIntro: "Zachovat i po opravě",
  });
  const customer = await execute(db, actor, createCustomer, { organizationId, name: "Pekárna" });
  const period = { organizationId, from: "2026-03-01", to: "2026-03-31" };
  const selection = { organizationId, from: period.from, fields: ["street", "city"] };
  const item = {
    id: randomUUID(),
    name: "Oprava",
    description: "",
    quantity: "1",
    unit: "ks",
    priceHalere: 1000,
    vatRate: 0,
    sourceId: null,
    sourceVersion: null,
  };
  const invoice = {
    ...(await execute(db, actor, prepareInvoice, { organizationId })),
    issueDate: period.from,
    dueDate: "2026-04-15",
    paymentMethod: "bank",
    customer: copyCustomer(organizationId, customer),
    items: [item],
  };
  const write = (issueDate = period.from) => ({
    organizationId,
    id: randomUUID(),
    version: 0,
    invoice: { ...invoice, issueDate },
    requestId: randomUUID(),
  });
  const issue = (issueDate?: string) => execute(db, actor, issueInvoice, write(issueDate));
  const move = async () =>
    execute(db, actor, updateSupplierSettings, {
      ...(await execute(db, actor, readSupplierSettings, { organizationId })),
      street: "Nová 14",
      city: "Brno",
      name: "Nová firma",
      bankAccount: "654338/0800",
    });
  const review = async () => {
    const result = await execute(db, actor, previewBulkCorrections, { ...selection, offset: 0 });
    const selected = result.items
      .filter((r) => !r.excluded)
      .map(({ id, version, lockVersion }) => ({ id, version, lockVersion }));
    return {
      result,
      approval: { ...selection, selected, supplierVersion: result.supplierVersion },
    };
  };
  return { ...profile, period, selection, write, issue, move, review };
}

it("keeps supplier defaults, drafts and history separate from a delegated profile change", async () => {
  const profile = await example();
  const { actor, organizationId, issue, write, selection, review } = profile;
  const agent = await delegateGrant(profile, ["supplier:read", "supplier:write"]);
  const initial = await issue();
  const draft = await execute(db, actor, saveInvoiceDraft, write());
  const before = await execute(db, agent, readBillingProfile, { organizationId });
  expect(before).not.toHaveProperty("bankAccount");
  expect(before).not.toHaveProperty("emailTemplate");
  const input = {
    organizationId,
    version: before.version,
    changes: { name: "Nová firma", city: " Brno ", ico: "00345678", dic: "cz00345678" },
  };
  const changed = await execute(db, agent, patchBillingProfile, input);
  expect(changed).toEqual({
    ...before,
    ...input.changes,
    dic: "CZ00345678",
    city: "Brno",
    version: before.version + 1,
  });
  await expect(execute(db, agent, patchBillingProfile, input)).rejects.toMatchObject(conflict);
  expect(
    await execute(db, agent, patchBillingProfile, { ...input, version: changed.version })
  ).toEqual(changed);
  const fields = { name: "Nová firma", city: "Brno", bankAccount: "1234570/0100" };
  expect(await execute(db, actor, prepareInvoice, { organizationId })).toMatchObject({
    supplier: { fields },
  });
  for (const { id } of [initial, draft])
    expect(await execute(db, actor, readInvoice, { organizationId, id })).toMatchObject({
      invoice: { version: 1, supplier: { fields: { name: "Původní firma", city: "Písek" } } },
    });
  const reviewer = await delegateGrant(profile, ["invoice:read", "supplier:read"]);
  const corrector = await delegateGrant(profile, [
    "invoice:read",
    "invoice:corrections:write",
    "supplier:read",
  ]);
  const { result, approval } = await review();
  expect(await execute(db, reviewer, previewBulkCorrections, { ...selection, offset: 0 })).toEqual(
    result
  );
  for (const limited of [
    agent,
    reviewer,
    await delegateGrant(profile, ["invoice:read", "invoice:corrections:write"]),
  ])
    await expect(execute(db, limited, applyBulkCorrections, approval)).rejects.toMatchObject(
      denied
    );
  await expect(execute(db, corrector, patchBillingProfile, input)).rejects.toMatchObject(denied);
  expect(await execute(db, corrector, applyBulkCorrections, approval)).toEqual({ updated: 1 });
  const audit = await db
    .select()
    .from(operationEvent)
    .where(eq(operationEvent.grantId, corrector.oauth.grantId));
  expect(audit).toMatchObject([
    { operation: applyBulkCorrections.name, recordId: initial.id, surface: "mcp" },
  ]);
  expect(await execute(db, actor, readInvoice, { organizationId, id: initial.id })).toMatchObject({
    invoice: { version: 2, supplier: { fields: { ...fields, name: "Původní firma" } } },
  });
  expect(
    await execute(db, actor, readInvoice, { organizationId, id: initial.id, version: 1 })
  ).toMatchObject({ invoice: { supplier: { fields: { city: "Písek" } } } });
});

it("stores profile preferences only for owners and exposes only the format in export previews", async () => {
  const { actor, organizationId, other, memberId } = await fixture();
  const prefs = await execute(db, actor, readAccountingSettings, { organizationId });
  expect(prefs).toMatchObject({ method: null, band: null, version: 0, format: "bundle" });
  await expect(
    execute(db, actor, updateAccountingSettings, { ...prefs, band: 1 })
  ).rejects.toMatchObject(invalid);
  const updated = await execute(db, actor, updateAccountingSettings, {
    ...prefs,
    method: "flat-tax",
    band: 2,
    format: "csv",
  });
  expect(updated.version).toBe(1);
  await expect(execute(db, actor, updateAccountingSettings, prefs)).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, readAccountingSettings, { organizationId: other })).toEqual({
    ...prefs,
    organizationId: other,
  });
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  await expect(
    execute(db, actor, readAccountingSettings, { organizationId })
  ).rejects.toMatchObject(denied);
  await expect(execute(db, actor, updateAccountingSettings, updated)).rejects.toMatchObject(denied);
  const preview = await execute(db, actor, previewAccountingExport, {
    organizationId,
    from: "2026-01-01",
    to: "2026-01-31",
  });
  expect(preview.format).toBe("csv");
  expect(preview).not.toHaveProperty("method");
});

it("treats client UUID casing consistently when retrying locks and approving supplier changes", async () => {
  const { actor, organizationId, write, move, review } = await example();
  const id = "A1234567-89AB-4DEF-9ABC-0123456789AB";
  const issued = await execute(db, actor, issueInvoice, { ...write(), id });
  const lock = {
    organizationId,
    id,
    version: issued.version,
    lockVersion: 0,
    locked: true,
    requestId: randomUUID(),
  };
  const first = await execute(db, actor, setInvoiceLock, lock);
  expect(await execute(db, actor, setInvoiceLock, lock)).toEqual(first);
  await execute(db, actor, setInvoiceLock, {
    ...lock,
    lockVersion: first.lockVersion,
    locked: false,
    requestId: randomUUID(),
  });
  await move();
  const { approval } = await review();
  const selected = { ...approval.selected[0], id };
  await expect(
    execute(db, actor, applyBulkCorrections, {
      ...approval,
      selected: [...approval.selected, selected],
    })
  ).rejects.toMatchObject(invalid);
  expect(
    await execute(db, actor, applyBulkCorrections, {
      ...approval,
      selected: [selected],
    })
  ).toEqual({ updated: 1 });
});

it("corrects only selected supplier fields, preserves prior revisions and skips credits, locks and drafts", async () => {
  const { actor, organizationId, issue, review, move, write } = await example();
  await issue("2026-02-28");
  await execute(db, actor, saveInvoiceDraft, write());
  const first = await issue();
  const second = await issue();
  const credited = await issue();
  const locked = await issue();
  await execute(db, actor, issueCreditNote, {
    organizationId,
    id: credited.id,
    version: credited.version,
    paymentVersion: 0,
    requestId: randomUUID(),
    issueDate: "2026-03-08",
    taxDate: "",
    reason: "Vráceno",
    lines: [{ id: credited.items[0].id, netHalere: 1000 }],
  });
  await execute(db, actor, setInvoiceLock, {
    organizationId,
    id: locked.id,
    version: 1,
    lockVersion: 0,
    locked: true,
    requestId: randomUUID(),
  });
  expect((await review()).result.items[0].excluded).toBe("unchanged");
  await move();
  const { result, approval } = await review();
  expect(result).toMatchObject({ invoices: 4, credits: 0, cancellations: 1 });
  expect(result.items.map((r) => r.excluded)).toEqual([
    null,
    null,
    "credited",
    "locked",
    "cancellation",
  ]);
  expect(result.items[0].changes.map((c) => c.field)).toEqual(["street", "city"]);
  const partial = { ...approval, selected: approval.selected.slice(0, 1) };
  expect(await execute(db, actor, applyBulkCorrections, partial)).toEqual({ updated: 1 });
  await expect(execute(db, actor, applyBulkCorrections, partial)).rejects.toMatchObject(conflict);
  const key = { organizationId, id: first.id };
  expect((await execute(db, actor, readInvoice, { ...key, version: 1 })).invoice).toEqual(first);
  const saved = await execute(db, actor, readInvoice, key);
  expect(saved.invoice).toEqual({
    ...first,
    version: 2,
    updatedAt: expect.any(String),
    supplier: {
      ...first.supplier,
      sourceVersion: result.supplierVersion,
      fields: { ...first.supplier.fields, city: "Brno", street: "Nová 14" },
    },
  });
  expect(saved.events[0].changes).toHaveLength(2);
  expect(
    (await execute(db, actor, readInvoice, { organizationId, id: second.id })).invoice
  ).toEqual(second);
});

it("rejects a stale batch atomically, including after unlocking, and checks membership and profile", async () => {
  const { actor, organizationId, other, memberId, move, review, issue, selection } =
    await example();
  const first = await issue();
  const second = await issue();
  const current = await move();
  const { approval } = await review();
  const key = { organizationId, id: second.id, version: 1 };
  await execute(db, actor, setInvoiceLock, {
    ...key,
    lockVersion: 0,
    locked: true,
    requestId: randomUUID(),
  });
  await expect(execute(db, actor, applyBulkCorrections, approval)).rejects.toMatchObject(conflict);
  expect((await execute(db, actor, readInvoice, { organizationId, id: first.id })).invoice).toEqual(
    first
  );
  await execute(db, actor, setInvoiceLock, {
    ...key,
    lockVersion: 1,
    locked: false,
    requestId: randomUUID(),
  });
  await expect(execute(db, actor, applyBulkCorrections, approval)).rejects.toMatchObject(conflict);
  const fresh = (await review()).approval;
  await expect(
    execute(db, actor, applyBulkCorrections, {
      ...fresh,
      organizationId: other,
      supplierVersion: 0,
    })
  ).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, applyBulkCorrections, { ...fresh, fields: ["vatStatus"] })
  ).rejects.toMatchObject(invalid);
  await execute(db, actor, updateSupplierSettings, { ...current, street: "Další 15" });
  await expect(execute(db, actor, applyBulkCorrections, fresh)).rejects.toMatchObject(conflict);
  const latest = (await review()).approval;
  await db.update(member).set({ role: "clerk" }).where(eq(member.id, memberId));
  await expect(
    execute(db, actor, previewBulkCorrections, { ...selection, offset: 0 })
  ).rejects.toMatchObject(denied);
  await expect(execute(db, actor, applyBulkCorrections, latest)).rejects.toMatchObject(denied);
});

it("applies historical names and company IDs only to selected tagged invoices without modifying the profile", async () => {
  const { actor, organizationId, issue, write, move, period } = await example();
  const before = await issue("2026-02-28");
  const original = write(period.from);
  const { customer } = original.invoice;
  const first = await execute(db, actor, importInvoice, {
    ...original,
    invoice: {
      ...original.invoice,
      customer: { ...customer, fields: { ...customer.fields, name: "Historická pekárna" } },
    },
    source: "archivace",
    externalId: "215",
    number: "FB20260021",
    variableSymbol: "000042",
    tags: [{ name: "Archivace" }],
  });
  expect(first.customer?.fields.name).toBe("Historická pekárna");
  const second = await issue(period.to);
  const after = await issue("2026-04-01");
  const untagged = await issue();
  const profile = await move();
  const ids = [before, second, after].map((row) => row.id);
  await execute(db, actor, updateInvoiceTags, {
    organizationId,
    ids,
    add: [{ name: "Archivace" }],
  });
  const overrides = { name: "Jan Novák", ico: "00123456" };
  const selection = { ...period, tag: "archivace", fields: ["name", "ico"], overrides };
  const preview = await execute(db, actor, previewBulkCorrections, { ...selection, offset: 0 });
  expect(preview.invoices).toBe(2);
  expect(preview.items.map((row) => row.number)).toEqual([first.number, second.number]);
  expect(preview.items[0].changes).toEqual([
    { field: "name", before: "Původní firma", after: overrides.name },
    { field: "ico", before: "01234567", after: overrides.ico },
  ]);
  const selected = preview.items.map(({ id, version, lockVersion }) => ({
    id,
    version,
    lockVersion,
  }));
  const approval = { ...selection, selected, supplierVersion: preview.supplierVersion };
  const read = async (id: string, version?: number) =>
    (await execute(db, actor, readInvoice, { organizationId, id, version })).invoice;
  await expect(
    execute(db, actor, applyBulkCorrections, { ...approval, to: "2026-03-30" })
  ).rejects.toMatchObject(conflict);
  await execute(db, actor, updateInvoiceTags, {
    organizationId,
    ids: [second.id],
    remove: ["Archivace"],
  });
  await expect(execute(db, actor, applyBulkCorrections, approval)).rejects.toMatchObject(conflict);
  expect(await read(first.id)).toEqual(first);
  await execute(db, actor, updateInvoiceTags, {
    organizationId,
    ids: [second.id],
    add: [{ name: "Archivace" }],
  });
  expect(await execute(db, actor, applyBulkCorrections, approval)).toEqual({ updated: 2 });
  expect(await execute(db, actor, readSupplierSettings, { organizationId })).toEqual(profile);
  for (const row of [first, second]) {
    expect(await read(row.id, 1)).toEqual(row);
    expect(await read(row.id)).toEqual({
      ...row,
      version: 2,
      updatedAt: expect.any(String),
      supplier: {
        ...row.supplier,
        sourceVersion: profile.version,
        fields: { ...row.supplier.fields, ...overrides },
      },
    });
  }
  for (const row of [before, after, untagged]) expect(await read(row.id)).toEqual(row);
  const single = await execute(db, actor, previewBulkCorrections, {
    ...selection,
    from: null,
    to: undefined,
    number: first.number,
    offset: 0,
  });
  expect(single.items).toMatchObject([{ id: first.id, excluded: "unchanged" }]);
  await expect(execute(db, actor, applyBulkCorrections, approval)).rejects.toMatchObject(conflict);
});

it("rejects unreviewed fields, unsupported manual corrections and backwards ranges", async () => {
  const { actor, issue, period, memberId } = await example();
  await issue();
  const selection = { ...period, fields: ["ico"], overrides: { ico: "12345678" } };
  const preview = await execute(db, actor, previewBulkCorrections, { ...selection, offset: 0 });
  const row = preview.items[0];
  const approval = {
    ...selection,
    supplierVersion: preview.supplierVersion,
    selected: [{ id: row.id, version: row.version, lockVersion: row.lockVersion }],
  };
  for (const changes of [
    { to: "2026-02-28" },
    { overrides: {} },
    { overrides: { ico: "123" } },
    { overrides: { ico: "" } },
    { overrides: { ...selection.overrides, name: "Other" } },
    { overrides: { ...selection.overrides, bankAccount: "1111/0100" } },
    { overrides: { ...selection.overrides, vatStatus: "payer" } },
  ]) {
    await expect(
      execute(db, actor, previewBulkCorrections, { ...selection, ...changes, offset: 0 })
    ).rejects.toMatchObject(invalid);
    await expect(
      execute(db, actor, applyBulkCorrections, { ...approval, ...changes })
    ).rejects.toMatchObject(invalid);
  }
  await db.update(member).set({ role: "clerk" }).where(eq(member.id, memberId));
  await expect(execute(db, actor, applyBulkCorrections, approval)).rejects.toMatchObject(denied);
});

it("compares revisions, additions and date moves only against a complete successful export for this period", async () => {
  const { actor, period, issue, move, review, write, other, organizationId } = await example();
  const initial = await issue();
  const moved = await issue();
  const preview = () => execute(db, actor, previewAccountingExport, period);
  const first = await preview();
  expect(first.comparison).toBeNull();
  const receipt = { ...period, snapshot: first.snapshot };
  await execute(db, actor, recordAccountingExport, receipt);
  expect((await preview()).comparison?.changes).toEqual([]);
  await execute(db, actor, correctInvoice, {
    ...write("2026-04-01"),
    id: moved.id,
    version: moved.version,
  });
  await move();
  await execute(db, actor, applyBulkCorrections, (await review()).approval);
  const newInvoice = write();
  newInvoice.invoice.supplier = (
    await execute(db, actor, prepareInvoice, { organizationId })
  ).supplier;
  const added = await execute(db, actor, issueInvoice, newInvoice);
  await expect(execute(db, actor, recordAccountingExport, receipt)).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, recordAccountingExport, { ...receipt, status: "paid" })
  ).rejects.toMatchObject(invalid);
  for (const filter of [
    { search: "Pekárna" },
    { dateBy: "tax" },
    { organizationId: other },
    { to: "2026-03-24" },
  ]) {
    expect(
      (await execute(db, actor, previewAccountingExport, { ...period, ...filter })).comparison
    ).toBeNull();
  }
  const last = await preview();
  expect(last.comparison?.changes).toMatchObject([
    { kind: "revised", id: initial.id, version: 2, previousVersion: 1 },
    { kind: "added", id: added.id, version: 1 },
    { kind: "moved", id: moved.id },
  ]);
  await execute(db, actor, recordAccountingExport, { ...period, snapshot: last.snapshot });
  expect((await preview()).comparison?.changes).toEqual([]);
});

it("pages revisions against the same export and identifies both sides of renumbering", async () => {
  const ctx = await example();
  const { actor, period, issue, organizationId } = ctx;
  const reader = await delegateGrant(ctx, ["invoice:read"]);
  const original = await issue();
  const second = await issue("2026-03-02");
  const preview = (options = {}) =>
    execute(db, reader, previewAccountingExport, { ...period, ...options });
  await execute(db, actor, recordAccountingExport, {
    ...period,
    snapshot: (await preview()).snapshot,
  });
  const changes = [
    { id: original.id, number: "FB-26/09" },
    { id: second.id, variableSymbol: "000023" },
  ];
  const plan = await execute(db, actor, previewInvoiceRenumbering, { organizationId, changes });
  await execute(db, actor, applyInvoiceRenumbering, {
    organizationId,
    changes,
    approval: plan.approval,
  });
  const added = await issue("2026-03-03");
  const first = await preview({ limit: 1 });
  expect(first).toMatchObject({
    total: 3,
    comparison: {
      total: 3,
      changes: [
        {
          id: original.id,
          number: "FB-26/09",
          previousNumber: original.number,
          kind: "revised",
          previousVersion: 1,
          version: 2,
        },
      ],
    },
  });
  const cursor = { snapshot: first.snapshot, exportedAt: first.comparison!.exportedAt };
  const rest = await preview({ ...cursor, offset: 1 });
  expect(rest.comparison?.changes).toEqual([
    { id: second.id, kind: "revised", number: second.number, version: 2, previousVersion: 1 },
    { id: added.id, kind: "added", number: added.number, version: 1 },
  ]);
  expect((await preview({ ...cursor, offset: 3 })).comparison?.changes).toEqual([]);
  await expect(preview({ limit: 101 })).rejects.toMatchObject(invalid);
  await expect(preview({ ...cursor, status: "unpaid" })).rejects.toMatchObject(conflict);
  await execute(db, actor, recordAccountingExport, { ...period, snapshot: first.snapshot });
  await expect(preview({ ...cursor, offset: 1 })).rejects.toMatchObject(conflict);
  expect((await preview()).comparison?.total).toBe(0);
  await issue();
  await expect(preview({ snapshot: first.snapshot })).rejects.toMatchObject(conflict);
});

it("limits each approval to one page and keeps later documents available for review", async () => {
  const { actor, selection, issue, move, review } = await example();
  for (let index = 0; index < bulkPageSize; index++) await issue();
  const last = await issue("2026-03-02");
  await move();
  const { result, approval } = await review();
  expect(result.invoices).toBe(bulkPageSize + 1);
  expect(approval.selected).toHaveLength(bulkPageSize);
  const next = () =>
    execute(db, actor, previewBulkCorrections, { ...selection, offset: bulkPageSize });
  const unapproved = { id: last.id, version: last.version, lockVersion: 0 };
  await expect(
    execute(db, actor, applyBulkCorrections, {
      ...approval,
      selected: [...approval.selected, unapproved],
    })
  ).rejects.toMatchObject(invalid);
  expect(await execute(db, actor, applyBulkCorrections, approval)).toEqual({
    updated: bulkPageSize,
  });
  expect((await review()).result.items.every((row) => row.excluded === "unchanged")).toBe(true);
  expect((await next()).items).toMatchObject([{ ...unapproved, excluded: null }]);
  await execute(db, actor, applyBulkCorrections, { ...approval, selected: [unapproved] });
  expect((await next()).items).toMatchObject([{ id: last.id, version: 2, excluded: "unchanged" }]);
}, 20000);

it("restores only reviewed accounts on paid invoices and invalidates the batch on any payment change", async () => {
  const profile = await example();
  const { actor, organizationId, issue, write, move } = profile;
  const owner = await delegateGrant(profile, [
    "invoice:read",
    "supplier:read",
    "invoice:corrections:write",
  ]);
  const override = "123457/0710";
  const bankAccount = "19-2000145399/0800";
  const settings = () => execute(db, actor, readSupplierSettings, { organizationId });
  await execute(db, actor, updateSupplierSettings, {
    ...(await settings()),
    additionalBankAccounts: [override],
  });
  const historical = write("2022-01-01");
  const imported = await execute(db, actor, importInvoice, {
    ...historical,
    invoice: {
      ...historical.invoice,
      bankAccountOverride: override,
      appearance: { template: "classic-v1", color: "forest", qrPayment: true },
      supplier: {
        ...historical.invoice.supplier,
        fields: { ...historical.invoice.supplier.fields, name: "Dodavatel v roce 2022" },
      },
    },
    source: "archivace",
    externalId: "123",
    number: "FB2022-01",
    variableSymbol: "0000123",
    tags: [{ name: "Archivace" }],
  });
  const second = await issue("2022-01-02");
  const untouched = await issue("2022-01-03");
  const before = await move();
  const pay = (id: string, paymentVersion = 0) =>
    execute(db, actor, recordInvoicePayment, {
      organizationId,
      id,
      requestId: randomUUID(),
      version: 1,
      paymentVersion,
      amountHalere: 1000,
      paidOn: "2022-01-15",
      method: "bank",
    });
  await pay(imported.id);
  const payment = await pay(second.id);
  await pay(untouched.id);
  const change = {
    organizationId,
    from: null,
    fields: ["bankAccount"],
    overrides: { bankAccount },
  };
  const review = async () => {
    const preview = await execute(db, owner, previewBulkCorrections, { ...change, offset: 0 });
    const selected = preview.items
      .filter((row) => row.id !== untouched.id)
      .map(({ id, version, lockVersion, accountApproval }) => ({
        id,
        version,
        lockVersion,
        accountApproval,
      }));
    return { preview, approval: { ...change, supplierVersion: preview.supplierVersion, selected } };
  };
  const { preview, approval } = await review();
  expect(preview.items[0]).toMatchObject({
    id: imported.id,
    excluded: null,
    accountApproval: expect.stringMatching(/^[a-f0-9]{64}$/),
    changes: [{ field: "bankAccount", before: override, after: bankAccount }],
  });
  expect(preview.items[1].changes).toEqual([
    { field: "bankAccount", before: "1234570/0100", after: bankAccount },
  ]);
  const [first, last] = approval.selected;
  for (const changes of [
    { selected: [{ ...first, accountApproval: undefined }] },
    { fields: ["bankAccount", "city"], overrides: { bankAccount, city: "Praha" } },
    { overrides: undefined },
    { overrides: { bankAccount: "" } },
    { overrides: { bankAccount: "123458/0710" } },
    { overrides: { bankAccount: "123457/0000" } },
  ]) {
    await expect(
      execute(db, owner, applyBulkCorrections, { ...approval, ...changes })
    ).rejects.toMatchObject(invalid);
  }
  await expect(
    execute(db, owner, correctInvoiceBilling, {
      organizationId,
      id: imported.id,
      version: 1,
      requestId: randomUUID(),
      supplier: { bankAccount },
    })
  ).rejects.toMatchObject(invalid);
  for (const changes of [
    { selected: [first, { ...last, accountApproval: first.accountApproval }] },
    { overrides: { bankAccount: "178124-4159/0710" } },
    { from: "2021-12-31" },
  ]) {
    await expect(
      execute(db, owner, applyBulkCorrections, { ...approval, ...changes })
    ).rejects.toMatchObject(conflict);
  }
  const limited = await delegateGrant(profile, ["invoice:read", "invoice:corrections:write"]);
  await expect(execute(db, limited, applyBulkCorrections, approval)).rejects.toMatchObject(denied);
  await execute(db, actor, reverseInvoicePayment, {
    organizationId,
    id: second.id,
    requestId: randomUUID(),
    version: 1,
    paymentVersion: 1,
    paymentId: payment.id,
  });
  await expect(execute(db, owner, applyBulkCorrections, approval)).rejects.toMatchObject(conflict);
  await pay(second.id, 2);
  await expect(execute(db, owner, applyBulkCorrections, approval)).rejects.toMatchObject(conflict);
  const read = (id: string, version?: number) =>
    execute(db, actor, readInvoice, { organizationId, id, version });
  expect((await read(imported.id)).invoice).toEqual(imported);
  const fresh = await review();
  expect(await execute(db, owner, applyBulkCorrections, fresh.approval)).toEqual({ updated: 2 });
  await expect(execute(db, owner, applyBulkCorrections, fresh.approval)).rejects.toMatchObject(
    conflict
  );
  for (const original of [imported, second]) {
    const result = await read(original.id);
    expect(result.invoice).toEqual({
      ...original,
      version: 2,
      updatedAt: expect.any(String),
      bankAccountOverride: null,
      supplier: { ...original.supplier, fields: { ...original.supplier.fields, bankAccount } },
    });
    expect(result.settlement).toMatchObject({ status: "paid", paidHalere: 1000 });
    expect(result.events[0].changes).toContainEqual({
      field: "bankAccount",
      before: original.bankAccountOverride ?? original.supplier.fields.bankAccount,
      after: bankAccount,
    });
    expect((await read(original.id, 1)).invoice).toEqual(original);
  }
  expect((await read(imported.id)).tags).toMatchObject([{ name: "Archivace" }]);
  const { draft } = await execute(db, actor, prepareInvoiceCopy, {
    organizationId,
    id: imported.id,
  });
  expect(draft.bankAccountOverride).toBeNull();
  expect(draft.supplier.fields.bankAccount).toBe(before.bankAccount);
  expect((await read(untouched.id)).invoice).toEqual(untouched);
  expect(await settings()).toEqual(before);
  expect((await review()).preview.items.map(({ excluded }) => excluded)).toEqual([
    "unchanged",
    "unchanged",
    null,
  ]);
});

it("limits bank account previews to fully paid, unlocked transfer invoices of the owner", async () => {
  const { actor, organizationId, memberId, issue, write } = await example();
  const cash = write();
  await execute(db, actor, saveInvoiceDraft, write());
  const rows = [
    await issue(),
    await issue(),
    await execute(db, actor, issueInvoice, {
      ...cash,
      invoice: { ...cash.invoice, paymentMethod: "cash" },
    }),
    await issue(),
    await issue(),
    await issue(),
  ];
  for (const [index, row] of rows.entries()) {
    if (!index) continue;
    await execute(db, actor, recordInvoicePayment, {
      organizationId,
      id: row.id,
      requestId: randomUUID(),
      paymentVersion: 0,
      version: 1,
      amountHalere: index === 1 ? 50 : 1000,
      paidOn: "2026-03-08",
      method: index === 2 ? "cash" : "bank",
    });
  }
  await execute(db, actor, setInvoiceLock, {
    organizationId,
    id: rows[3].id,
    version: 1,
    lockVersion: 0,
    locked: true,
    requestId: randomUUID(),
  });
  await execute(db, actor, issueCreditNote, {
    organizationId,
    id: rows[4].id,
    version: 1,
    paymentVersion: 1,
    requestId: randomUUID(),
    issueDate: "2026-03-08",
    taxDate: "",
    reason: "Vráceno",
    lines: [{ id: rows[4].items[0].id, netHalere: 1000 }],
  });
  const selection = {
    organizationId,
    from: null,
    fields: ["bankAccount"],
    overrides: { bankAccount: "123457/0710" },
  };
  const preview = () => execute(db, actor, previewBulkCorrections, { ...selection, offset: 0 });
  const { items, supplierVersion } = await preview();
  expect(items.map(({ excluded }) => excluded)).toEqual([
    "not_paid",
    "not_paid",
    "not_bank",
    "locked",
    "credited",
    null,
    "cancellation",
  ]);
  expect(items.filter((item) => item.accountApproval)).toHaveLength(1);
  const { id, version, lockVersion, accountApproval } = items[5];
  const approval = {
    ...selection,
    supplierVersion,
    selected: [{ id, version, lockVersion, accountApproval }],
  };
  await db.update(member).set({ role: "clerk" }).where(eq(member.id, memberId));
  await expect(preview()).rejects.toMatchObject(denied);
  await expect(execute(db, actor, applyBulkCorrections, approval)).rejects.toMatchObject(denied);
});
