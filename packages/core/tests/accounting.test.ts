import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { member } from "@cinkbot/db";
import {
  previewAccountingExport,
  readAccountingSettings,
  recordAccountingExport,
  updateAccountingSettings,
} from "../src/accounting-operations.ts";
import { bulkPageSize } from "../src/accounting.ts";
import { applyBulkCorrections, previewBulkCorrections } from "../src/bulk-corrections.ts";
import { createCustomer } from "../src/directory-operations.ts";
import {
  correctInvoice,
  issueCreditNote,
  issueInvoice,
  prepareInvoice,
  readInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { setInvoiceLock } from "../src/invoice-review-operations.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { readSupplierSettings, updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, fixture } from "./profile-fixture.ts";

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
    bankAccount: "1234567/0100",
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
      bankAccount: "654321/0800",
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
