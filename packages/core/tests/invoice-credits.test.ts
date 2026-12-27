import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  createCatalogItem,
  createCustomer,
  listCatalogItems,
  listCustomers,
  setCatalogItemArchived,
  setCustomerArchived,
} from "../src/directory-operations.ts";
import { prepareInvoiceEmail, prepareInvoiceReminder } from "../src/invoice-email-operations.ts";
import {
  correctInvoice,
  exportInvoices,
  issueCreditNote,
  issueInvoice,
  listInvoices,
  listInvoiceRows,
  prepareInvoice,
  previewCreditNote,
  readInvoice,
  readInvoiceForEdit,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { recordInvoicePayment } from "../src/invoice-payment-operations.ts";
import { copyCustomer, type CreditNoteInput } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { searchWorkspace } from "../src/workspace-search.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const conflict = { code: "conflict" };

async function example(payer = false) {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Školení"),
    ico: "01234567",
    street: "U Lesa 8",
    city: "Písek",
    postalCode: "397 01",
    ...(payer ? { dic: "CZ01234567", vatStatus: "payer" } : {}),
    email: "supplier@example.test",
    bankAccount: "1234567/0100",
    emailTemplate: "Zaplaťte prosím {částka}",
  });
  const customer = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Pekárna",
    email: "mail@example.test",
  });
  const item = {
    id: randomUUID(),
    name: "Přednáška",
    description: "",
    quantity: "2",
    unit: "ks",
    sourceId: null,
    sourceVersion: null,
    priceHalere: 5000,
    vatRate: payer ? 12 : 0,
  };
  const invoice = {
    ...(await execute(db, actor, prepareInvoice, { organizationId })),
    issueDate: "2022-03-01",
    dueDate: "2022-03-15",
    taxDate: payer ? "2022-03-01" : "",
    customer: copyCustomer(organizationId, customer),
    items: payer
      ? [item, { ...item, id: randomUUID(), quantity: "1", priceHalere: 3, vatRate: 21 }]
      : [item],
  };
  const key = { organizationId, id: randomUUID() };
  const original = await execute(db, actor, issueInvoice, {
    ...key,
    invoice,
    version: 0,
    requestId: randomUUID(),
  });
  const input: CreditNoteInput = {
    ...key,
    requestId: randomUUID(),
    version: original.version,
    paymentVersion: 0,
    reason: "Vrácení zboží",
    issueDate: "2022-04-04",
    taxDate: payer ? "2022-04-03" : "",
    lines: [{ id: item.id, netHalere: 10000 }],
  };
  return { ...profile, original, invoice, key, input };
}

it.each([false, true])(
  "ranks the original's own number ahead of a page of credits (payer %s)",
  async (payer) => {
    const { actor, organizationId, original, input } = await example(payer);
    const label = payer ? "Opravný daňový doklad" : "Storno faktura";
    for (let index = 0; index < 5; index++) {
      await execute(db, actor, issueCreditNote, {
        ...input,
        requestId: randomUUID(),
        paymentVersion: index,
        lines: [{ ...input.lines[0], netHalere: 1000 }],
      });
    }
    const query = { organizationId, search: original.number };
    const first = await execute(db, actor, listInvoices, { ...query, limit: 1 });
    expect(first).toMatchObject({ total: 6, items: [{ id: original.id }] });
    const { items } = await execute(db, actor, searchWorkspace, query);
    expect(items).toHaveLength(4);
    expect(items[0]).toEqual({
      id: original.id,
      view: "invoices",
      number: original.number,
      name: "Faktura " + original.number,
      detail: "Pekárna",
    });
    const rest = await execute(db, actor, searchWorkspace, { ...query, offset: 4 });
    expect(rest.items).toHaveLength(2);
    const all = [...items, ...rest.items];
    const full = await execute(db, actor, listInvoices, query);
    const rows = await execute(db, actor, listInvoiceRows, query);
    expect(rows.items.map((row) => row.credit?.originalNumber)).toEqual(
      full.items.map((row) => row.credit?.originalNumber)
    );
    expect(all.map(({ id }) => id)).toEqual(full.items.map(({ id }) => id));
    expect(new Set(all.map(({ id }) => id)).size).toBe(6);
    for (const credit of all.slice(1)) expect(credit.name).toBe(label + " " + credit.number);
    const own = await execute(db, actor, searchWorkspace, { ...query, search: items[1].number });
    expect(own.items).toEqual([items[1]]);
  }
);

it("searches only active records in the authorized workspace, paging minimal results per category", async () => {
  const ctx = await example();
  const { actor, organizationId, other, original, invoice } = ctx;
  const writer = await delegateGrant(ctx, ["invoice:write", "directory:read"]);
  const reader = await delegateGrant(ctx, ["invoice:read"]);
  const agent = await delegateGrant(ctx, ["directory:read", "invoice:read"]);
  const query = { organizationId, search: "  pekarna  " };
  for (const limited of [reader, writer]) {
    await expect(execute(db, limited, searchWorkspace, query)).rejects.toMatchObject({
      code: "access_denied",
    });
  }
  await expect(
    execute(db, agent, searchWorkspace, { ...query, organizationId: other })
  ).rejects.toMatchObject({ code: "access_denied" });
  for (const extra of [
    { search: "  " },
    { search: "x" },
    { search: "a\nb" },
    { limit: 21 },
    { offset: -1 },
    { archived: true },
  ]) {
    await expect(execute(db, agent, searchWorkspace, { ...query, ...extra })).rejects.toMatchObject(
      { code: "invalid_input" }
    );
  }
  await execute(db, actor, createCustomer, { organizationId: other, name: "Pekárna mimo profil" });
  const hidden = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Pekárna dříve",
  });
  await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: hidden.id,
    version: hidden.version,
    archived: true,
  });
  const added = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Pekárna nová",
    ico: "87654321",
    note: "Private",
  });
  const item = await execute(db, actor, createCatalogItem, {
    organizationId,
    name: "Pečivo",
    description: "Pekárna",
    unit: "ks",
    priceHalere: 20000,
  });
  const archived = await execute(db, actor, createCatalogItem, {
    organizationId,
    name: "Pekárna archiv",
    unit: "ks",
    priceHalere: 100,
  });
  await execute(db, actor, setCatalogItemArchived, {
    organizationId,
    id: archived.id,
    version: archived.version,
    archived: true,
  });
  const draft = await execute(db, actor, saveInvoiceDraft, {
    organizationId,
    id: randomUUID(),
    requestId: randomUUID(),
    version: 0,
    invoice,
  });
  const { items } = await execute(db, agent, searchWorkspace, query);
  const documents = await execute(db, agent, listInvoices, query);
  const customers = await execute(db, agent, listCustomers, query);
  const catalog = await execute(db, agent, listCatalogItems, query);
  expect(items.map(({ id }) => id)).toEqual(
    [...documents.items, ...customers.items, ...catalog.items].map(({ id }) => id)
  );
  expect(items).toHaveLength(5);
  expect(items).toContainEqual({
    id: draft.id,
    name: "Koncept faktury",
    detail: "Pekárna",
    view: "invoices",
  });
  expect(items).toContainEqual({
    id: invoice.customer.sourceId,
    name: "Pekárna",
    detail: "",
    view: "customers",
  });
  expect(items).toContainEqual({
    id: added.id,
    name: added.name,
    detail: "IČO 87654321",
    view: "customers",
  });
  expect(items).toContainEqual({ id: item.id, name: "Pečivo", detail: "ks", view: "catalog" });
  expect(items).toContainEqual({
    id: original.id,
    name: "Faktura " + original.number,
    number: original.number,
    detail: "Pekárna",
    view: "invoices",
  });
  const first = await execute(db, agent, searchWorkspace, { ...query, limit: 1 });
  const next = await execute(db, agent, searchWorkspace, { ...query, limit: 1, offset: 1 });
  expect(first.items).toEqual([items[0], items[2], items[4]]);
  expect(next.items).toEqual([items[1], items[3]]);
});

it("issues a linked cancellation once, preserves the original and offsets its balance without a payment", async () => {
  const ctx = await example();
  const { actor, organizationId, original, invoice, key, input } = ctx;
  const agent = await delegateGrant(ctx, ["invoice:credits:write"]);
  const [note, retry] = await Promise.all([
    execute(db, agent, issueCreditNote, input),
    execute(db, agent, issueCreditNote, input),
  ]);
  expect(retry).toEqual(note);
  expect(note).toMatchObject({
    number: "2022-002",
    status: "issued",
    version: 1,
    supplier: original.supplier,
    customer: original.customer,
    appearance: { qrPayment: false },
    variableSymbol: null,
    items: original.items,
    totals: { netHalere: -10000, vatHalere: 0, grossHalere: -10000 },
    credit: {
      originalId: key.id,
      originalVersion: 1,
      originalNumber: original.number,
      reason: input.reason,
    },
  });
  const detail = await execute(db, actor, readInvoice, key);
  expect(detail.invoice).toEqual(original);
  expect(detail.credits).toMatchObject([{ id: note.id, number: note.number }]);
  expect(await execute(db, actor, readInvoiceForEdit, key)).toBeNull();
  expect(await execute(db, actor, readInvoiceForEdit, { ...key, id: note.id })).toBeNull();
  expect(detail.settlement).toMatchObject({
    status: "credited",
    paidHalere: 0,
    creditedHalere: 10000,
    outstandingHalere: 0,
    paymentVersion: 1,
  });
  expect(await execute(db, actor, listInvoices, { organizationId })).toMatchObject({
    total: 2,
    paidCount: 0,
    unpaidCount: 0,
    overdueCount: 0,
  });
  for (const id of [key.id, note.id]) {
    const change = {
      organizationId,
      id,
      requestId: randomUUID(),
      version: 1,
      invoice: { ...invoice, note: "Changed" },
    };
    await expect(execute(db, actor, correctInvoice, change)).rejects.toMatchObject(conflict);
    await expect(
      execute(db, actor, issueCreditNote, {
        ...input,
        id,
        requestId: randomUUID(),
        paymentVersion: id === key.id ? 1 : 0,
      })
    ).rejects.toMatchObject(conflict);
    await expect(
      execute(db, actor, prepareInvoiceReminder, { organizationId, id })
    ).rejects.toMatchObject(conflict);
  }
  const email = await execute(db, actor, prepareInvoiceEmail, { organizationId, id: note.id });
  expect(email.subject).toContain("Storno faktura");
  expect(email.message).toContain(original.number);
  expect(email.message).not.toContain("Zaplaťte");
  expect((await execute(db, actor, prepareInvoiceEmail, key)).message).toContain("původní fakturu");
  await expect(
    execute(db, actor, issueCreditNote, { ...input, reason: "Changed" })
  ).rejects.toMatchObject(conflict);
});

it("previews only authorized originals and predicts the same signed VAT and settlement without posting", async () => {
  const ctx = await example(true);
  const { actor, key, input, original, organizationId, other } = ctx;
  const agent = await delegateGrant(ctx, ["invoice:read", "invoice:credits:write"]);
  const preview = (request: unknown) => execute(db, agent, previewCreditNote, request);
  for (const scope of ["invoice:read", "invoice:credits:write"]) {
    const limited = await delegateGrant(ctx, [scope]);
    await expect(execute(db, limited, previewCreditNote, input)).rejects.toMatchObject({
      code: "access_denied",
    });
  }
  await expect(preview({ ...input, organizationId: other })).rejects.toMatchObject({
    code: "access_denied",
  });
  await expect(
    execute(db, actor, previewCreditNote, { ...input, organizationId: other })
  ).rejects.toMatchObject({ code: "not_found" });
  const before = await execute(db, actor, readInvoice, key);
  const id = original.items[1].id;
  const request = { ...input, lines: [{ id, netHalere: 1 }] };
  const proposed = await preview(request);
  expect(proposed).toEqual({
    type: "credit",
    issueDate: request.issueDate,
    taxDate: request.taxDate,
    number: "2022-002",
    credit: {
      originalId: key.id,
      originalVersion: original.version,
      originalNumber: original.number,
      reason: input.reason,
      lines: [{ id, netHalere: 1, vatHalere: 1, grossHalere: 2 }],
    },
    totals: { netHalere: -1, vatHalere: -1, grossHalere: -2 },
    settlementBefore: before.settlement,
    settlementAfter: {
      status: "unpaid",
      paymentVersion: 1,
      paidHalere: 0,
      creditedHalere: 2,
      outstandingHalere: 11202,
      overpaidHalere: 0,
    },
  });
  expect(await preview({ ...request, requestId: undefined })).toEqual(proposed);
  expect(await preview(request)).toEqual(proposed);
  expect(await execute(db, actor, readInvoice, key)).toEqual(before);
  expect((await execute(db, actor, listInvoices, { organizationId })).total).toBe(1);
  const issued = await execute(db, agent, issueCreditNote, request);
  expect(issued).toMatchObject({
    number: proposed.number,
    credit: proposed.credit,
    totals: proposed.totals,
  });
  expect((await execute(db, actor, readInvoice, key)).settlement).toEqual(proposed.settlementAfter);
  await expect(preview(request)).rejects.toMatchObject({
    code: "conflict",
    issues: [{ field: "requestId", code: "already_used" }],
  });
  expect(await execute(db, agent, issueCreditNote, request)).toEqual(issued);
  const next = { ...input, paymentVersion: 1, requestId: randomUUID() };
  await expect(preview({ ...next, id: issued.id })).rejects.toMatchObject(conflict);
  await expect(
    preview({ ...next, lines: [...next.lines, { id, netHalere: 3 }] })
  ).rejects.toMatchObject({
    code: "invalid_input",
    issues: [{ field: "lines.1.netHalere", code: "exceeds_creditable" }],
  });
  expect(await preview({ ...next, lines: [...next.lines, { id, netHalere: 2 }] })).toMatchObject({
    number: "2022-003",
    totals: { netHalere: -10002, vatHalere: -1200, grossHalere: -11202 },
    settlementBefore: proposed.settlementAfter,
    settlementAfter: {
      status: "credited",
      paymentVersion: 2,
      outstandingHalere: 0,
      overpaidHalere: 0,
    },
  });
});

it("keeps all haléře of mixed-rate VAT across repeated discounts and exports by correction date", async () => {
  const { actor, original, organizationId, key, input } = await example(true);
  const scope = { organizationId, from: "2022-03-01", to: "2022-03-31" };
  const march = await execute(db, actor, exportInvoices, scope);
  const id = original.items[1].id;
  const first = await execute(db, actor, issueCreditNote, {
    ...input,
    lines: [{ id, netHalere: 1 }],
  });
  expect(first.totals).toEqual({ netHalere: -1, vatHalere: -1, grossHalere: -2 });
  const amounts = async (status = "issued", search = "") =>
    (await execute(db, actor, listInvoices, { organizationId, status, search })).issuedSummary;
  expect(await amounts()).toEqual({
    count: 2,
    paymentCount: 0,
    refundCount: 0,
    grossHalere: "11202",
    paidHalere: "0",
    outstandingHalere: "11202",
    unpaidCount: 1,
    overdueCount: 1,
    overdueHalere: "11202",
  });
  expect(await amounts("issued", first.number!)).toEqual({
    count: 1,
    paymentCount: 0,
    refundCount: 0,
    grossHalere: "-2",
    paidHalere: "0",
    outstandingHalere: "0",
    unpaidCount: 0,
    overdueCount: 0,
    overdueHalere: "0",
  });
  // An original's balance still reflects credits outside the active filter.
  expect(await amounts("unpaid")).toMatchObject({
    count: 1,
    grossHalere: "11204",
    outstandingHalere: "11202",
    unpaidCount: 1,
    overdueCount: 1,
    overdueHalere: "11202",
  });
  const detail = await execute(db, actor, readInvoice, key);
  expect(detail.creditable?.[1]).toEqual({ id, netHalere: 2, vatHalere: 0, grossHalere: 2 });
  expect((await execute(db, actor, prepareInvoiceReminder, key)).outstandingHalere).toBe(11202);
  await expect(
    execute(db, actor, exportInvoices, { ...scope, snapshot: march.snapshot })
  ).rejects.toMatchObject(conflict);
  const second = await execute(db, actor, issueCreditNote, {
    ...input,
    requestId: randomUUID(),
    paymentVersion: 1,
    lines: [...input.lines, { id, netHalere: 2 }],
  });
  expect(second.totals).toEqual({ netHalere: -10002, vatHalere: -1200, grossHalere: -11202 });
  const day = { organizationId, from: input.taxDate, to: input.taxDate };
  expect(await execute(db, actor, exportInvoices, day)).toMatchObject({ total: 0 });
  expect(await execute(db, actor, exportInvoices, { ...day, dateBy: "tax" })).toMatchObject({
    total: 2,
    grossHalere: "-11204",
  });
  expect(await execute(db, actor, exportInvoices, { ...scope, to: input.issueDate })).toMatchObject(
    { total: 3, grossHalere: "0" }
  );
});

it("rejects foreign, incomplete, duplicate, stale and excessive requests before numbering", async () => {
  const ctx = await example(true);
  const { actor, other, input, invoice, organizationId } = ctx;
  const writer = await delegateGrant(ctx, ["invoice:write", "invoice:corrections:write"]);
  await expect(execute(db, writer, issueCreditNote, input)).rejects.toMatchObject({
    code: "access_denied",
  });
  await expect(
    execute(db, actor, issueCreditNote, { ...input, organizationId: other })
  ).rejects.toMatchObject({ code: "not_found" });
  const draft = await execute(db, actor, saveInvoiceDraft, {
    organizationId,
    id: randomUUID(),
    requestId: randomUUID(),
    invoice,
    version: 0,
  });
  await expect(
    execute(db, actor, issueCreditNote, { ...input, id: draft.id })
  ).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, previewCreditNote, { ...input, id: draft.id })
  ).rejects.toMatchObject(conflict);
  for (const changes of [
    { reason: "  " },
    { taxDate: "" },
    { taxDate: "2022-02-28" },
    { taxDate: "2022-04-05" },
    { issueDate: "9999-12-30" },
    { lines: [] },
    { lines: [...input.lines, ...input.lines] },
    { lines: [{ id: randomUUID(), netHalere: 1 }] },
    ...[-1, 0, 10001].map((netHalere) => ({ lines: [{ ...input.lines[0], netHalere }] })),
  ]) {
    await expect(
      execute(db, actor, previewCreditNote, { ...input, ...changes })
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      execute(db, actor, issueCreditNote, { ...input, ...changes })
    ).rejects.toMatchObject({ code: "invalid_input" });
  }
  await expect(execute(db, actor, issueCreditNote, { ...input, version: 2 })).rejects.toMatchObject(
    conflict
  );
  const results = await Promise.allSettled(
    [input, { ...input, requestId: randomUUID() }].map((command) =>
      execute(db, actor, issueCreditNote, command)
    )
  );
  expect(results.filter((x) => x.status === "fulfilled")).toMatchObject([
    { value: { number: "2022-002" } },
  ]);
  expect(results.filter((x) => x.status === "rejected")).toMatchObject([{ reason: conflict }]);
});

it("requires a fresh balance and distinguishes crediting a paid invoice from actually refunding money", async () => {
  const { actor, key, input } = await example();
  const payment = {
    ...key,
    requestId: randomUUID(),
    version: 1,
    paymentVersion: 0,
    amountHalere: 8000,
    paidOn: "2022-04-01",
    method: "bank",
  };
  await execute(db, actor, recordInvoicePayment, payment);
  await expect(execute(db, actor, previewCreditNote, input)).rejects.toMatchObject({
    code: "conflict",
    issues: [{ field: "paymentVersion", code: "stale" }],
  });
  await expect(execute(db, actor, issueCreditNote, input)).rejects.toMatchObject(conflict);
  const preview = await execute(db, actor, previewCreditNote, { ...input, paymentVersion: 1 });
  expect(preview).toMatchObject({
    type: "cancellation",
    totals: { netHalere: -10000, vatHalere: 0, grossHalere: -10000 },
    settlementBefore: {
      status: "partial",
      outstandingHalere: 2000,
      paidHalere: 8000,
      overpaidHalere: 0,
    },
    settlementAfter: {
      status: "overpaid",
      outstandingHalere: 0,
      paidHalere: 8000,
      overpaidHalere: 8000,
    },
  });
  const note = await execute(db, actor, issueCreditNote, { ...input, paymentVersion: 1 });
  expect((await execute(db, actor, readInvoice, key)).settlement).toEqual(preview.settlementAfter);
  const summary = async () =>
    (await execute(db, actor, listInvoices, { organizationId: key.organizationId })).issuedSummary;
  expect(await summary()).toEqual({
    count: 2,
    paymentCount: 1,
    refundCount: 0,
    grossHalere: "0",
    paidHalere: "8000",
    outstandingHalere: "0",
    unpaidCount: 0,
    overdueCount: 0,
    overdueHalere: "0",
  });
  expect((await execute(db, actor, readInvoice, key)).settlement).toMatchObject({
    paidHalere: 8000,
    overpaidHalere: 8000,
    status: "overpaid",
    paymentVersion: 2,
  });
  const refund = {
    ...payment,
    requestId: randomUUID(),
    refund: true,
    paidOn: "2022-04-05",
    paymentVersion: 2,
  };
  await expect(
    execute(db, actor, recordInvoicePayment, { ...refund, id: note.id, paymentVersion: 0 })
  ).rejects.toMatchObject({ code: "invalid_input" });
  await execute(db, actor, recordInvoicePayment, refund);
  expect(await summary()).toEqual({
    count: 2,
    paymentCount: 1,
    refundCount: 1,
    grossHalere: "0",
    paidHalere: "0",
    outstandingHalere: "0",
    unpaidCount: 0,
    overdueCount: 0,
    overdueHalere: "0",
  });
  expect((await execute(db, actor, readInvoice, key)).settlement).toMatchObject({
    paidHalere: 0,
    overpaidHalere: 0,
    status: "credited",
    paymentVersion: 3,
  });
});
