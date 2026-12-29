import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createCustomer } from "../src/directory-operations.ts";
import {
  correctInvoice,
  correctInvoiceBilling,
  exportInvoices,
  importInvoice,
  issueCreditNote,
  issueInvoice,
  listInvoices,
  prepareInvoice,
  previewCreditNote,
  previewInvoiceCorrection,
  previewInvoiceImport,
  readInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { recordInvoicePayment } from "../src/invoice-payment-operations.ts";
import { prepareInvoiceCopy } from "../src/invoice-copy.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

async function example() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Firma"),
    ico: "01234567",
    dic: "CZ01234567",
    vatStatus: "payer",
    street: "Ulice 12",
    city: "Písek",
    postalCode: "397 01",
    bankAccount: "1234570/0100",
  });
  const customer = await execute(db, actor, createCustomer, { organizationId, name: "Dílna" });
  const key = { organizationId, id: randomUUID() };
  const date = "2021-03-08";
  const line = {
    id: randomUUID(),
    name: "Servis",
    sourceId: null,
    sourceVersion: null,
    quantity: "1",
    unit: "ks",
    description: "",
    vatRate: 21,
    priceHalere: 10_000,
  };
  const discount = { ...line, id: randomUUID(), name: "Sleva", priceHalere: -501, quantity: "0,5" };
  const rounding = { ...line, id: randomUUID(), name: "Zaokrouhlení", priceHalere: -1, vatRate: 0 };
  const invoice = {
    ...(await execute(db, actor, prepareInvoice, { organizationId })),
    customer: copyCustomer(organizationId, customer),
    issueDate: date,
    taxDate: date,
    dueDate: "2021-03-22",
    items: [line, discount, rounding],
  };
  const draft = { ...key, requestId: randomUUID(), version: 0, invoice };
  const request = {
    ...draft,
    number: "FB20210021",
    source: "archivace",
    externalId: "21",
    expectedGrossHalere: 11_795,
  };
  return { ...profile, date, key, line, discount, rounding, invoice, draft, request };
}

it("previews original and automatic imports without reserving any numbers or changing data", async () => {
  const profile = await example();
  const { actor, organizationId, request } = profile;
  const limited = await delegateGrant(profile, ["invoice:write"]);
  await expect(execute(db, limited, previewInvoiceImport, request)).rejects.toMatchObject({
    code: "access_denied",
  });
  const reader = await delegateGrant(profile, ["invoice:read"]);
  await expect(execute(db, reader, previewInvoiceImport, request)).rejects.toMatchObject({
    code: "access_denied",
  });
  const agent = await delegateGrant(profile, ["invoice:read", "invoice:write"]);
  const preview = (input: unknown) => execute(db, agent, previewInvoiceImport, input);
  const automatic = { ...request, numbering: "automatic", number: undefined };
  const proposal = await preview(automatic);
  expect(proposal.number).toBeTruthy();
  expect(proposal.blockers).toEqual([]);
  const missingTax = { ...request, invoice: { ...request.invoice, taxDate: "" } };
  const issue = { code: "invalid_input", issues: [{ field: "invoice.taxDate", code: "required" }] };
  await expect(preview(missingTax)).rejects.toMatchObject(issue);
  await expect(execute(db, agent, importInvoice, missingTax)).rejects.toMatchObject(issue);
  expect(await preview({ ...automatic, id: randomUUID(), requestId: undefined })).toEqual(proposal);
  const original = { ...request, variableSymbol: "000021" };
  await expect(preview({ ...original, expectedGrossHalere: 1 })).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(await preview(original)).toMatchObject({
    number: request.number,
    symbol: "000021",
    totals: { grossHalere: request.expectedGrossHalere },
  });
  expect(await execute(db, actor, listInvoices, { organizationId })).toMatchObject({ total: 0 });
  expect(await execute(db, agent, importInvoice, automatic)).toMatchObject({
    number: proposal.number,
    variableSymbol: proposal.symbol,
    totals: proposal.totals,
  });
  const second = { ...request, id: randomUUID(), externalId: "different" };
  await expect(preview(second)).rejects.toMatchObject({ code: "conflict" });
  await expect(preview({ ...second, requestId: randomUUID() })).resolves.toMatchObject({
    number: request.number,
  });
  await expect(
    preview({ ...request, id: randomUUID(), requestId: undefined })
  ).rejects.toMatchObject({
    code: "duplicate",
  });
  await expect(
    preview({ ...second, requestId: randomUUID(), number: proposal.number })
  ).rejects.toMatchObject({ code: "duplicate" });
});

it("preserves historical discounts and rounding through read, revision, export and settlement", async () => {
  const profile = await example();
  const { actor, organizationId, key, invoice, date, request, line } = profile;
  const importer = await delegateGrant(profile, ["invoice:write"]);
  const totals = { netHalere: 9_748, vatHalere: 2_047, grossHalere: 11_795 };
  await expect(
    execute(db, importer, importInvoice, { ...request, expectedGrossHalere: 11_796 })
  ).rejects.toMatchObject({ code: "invalid_input" });
  const imported = await execute(db, importer, importInvoice, request);
  expect(imported).toMatchObject({ totals, items: invoice.items });
  const copy = await execute(db, actor, prepareInvoiceCopy, key);
  expect(copy.warnings).toEqual(["negative_lines"]);
  expect(copy.draft.items.map((item) => item.priceHalere)).toEqual([10_000, -501, -1]);
  await expect(
    execute(db, actor, saveInvoiceDraft, {
      organizationId,
      id: randomUUID(),
      requestId: randomUUID(),
      version: 0,
      invoice: copy.draft,
    })
  ).rejects.toMatchObject({ code: "invalid_input" });
  expect(await execute(db, importer, importInvoice, request)).toEqual(imported);
  const read = () => execute(db, actor, readInvoice, key);
  expect(await read()).toMatchObject({
    creditable: [],
    settlement: { outstandingHalere: totals.grossHalere },
  });
  const credit = {
    ...key,
    version: 1,
    paymentVersion: 0,
    issueDate: date,
    taxDate: date,
    requestId: randomUUID(),
    lines: [{ id: line.id, netHalere: 1 }],
    reason: "Oprava",
  };
  const blocked = {
    code: "invalid_input",
    issues: [{ field: "lines", code: "negative_invoice_lines" }],
  };
  await expect(execute(db, actor, previewCreditNote, credit)).rejects.toMatchObject(blocked);
  await expect(execute(db, actor, issueCreditNote, credit)).rejects.toMatchObject(blocked);
  const edit = { ...key, version: 1, invoice: { ...invoice, note: "Archiv" } };
  expect((await execute(db, actor, previewInvoiceCorrection, edit)).totals).toEqual(totals);
  await execute(db, actor, correctInvoice, { ...edit, requestId: randomUUID() });
  await execute(db, actor, correctInvoiceBilling, {
    ...key,
    version: 2,
    supplier: { city: "Praha" },
    requestId: randomUUID(),
  });
  expect((await execute(db, actor, readInvoice, { ...key, version: 1 })).invoice).toEqual(imported);
  await execute(db, actor, recordInvoicePayment, {
    ...key,
    version: 3,
    paymentVersion: 0,
    requestId: randomUUID(),
    amountHalere: totals.grossHalere,
    paidOn: date,
    method: "bank",
    note: "",
  });
  const saved = {
    id: key.id,
    version: 3,
    items: invoice.items,
    totals,
    settlement: { status: "paid" },
  };
  expect((await execute(db, actor, listInvoices, { organizationId })).items).toMatchObject([saved]);
  expect(
    await execute(db, actor, exportInvoices, { organizationId, from: date, to: date })
  ).toMatchObject({
    grossHalere: String(totals.grossHalere),
    items: [saved],
  });
});

it("limits signed lines to imports with positive net and nonnegative VAT", async () => {
  const { actor, line, discount, rounding, invoice, draft, key, request } = await example();
  const invalid = { code: "invalid_input" };
  for (const items of [
    [line, { ...discount, quantity: "-1" }],
    [line, { ...discount, quantity: "1", priceHalere: -10_000 }],
    [line, { ...rounding, priceHalere: -10_001 }],
    [{ ...line, vatRate: 0 }, discount],
    [line, { ...rounding, quantity: "9007199254740992" }],
  ]) {
    await expect(
      execute(db, actor, importInvoice, {
        ...request,
        expectedGrossHalere: undefined,
        invoice: { ...invoice, items },
      })
    ).rejects.toMatchObject(invalid);
  }
  await expect(execute(db, actor, saveInvoiceDraft, draft)).rejects.toMatchObject(invalid);
  await expect(execute(db, actor, issueInvoice, draft)).rejects.toMatchObject(invalid);
  await execute(db, actor, issueInvoice, { ...draft, invoice: { ...invoice, items: [line] } });
  const edit = { ...key, version: 1, invoice };
  await expect(execute(db, actor, previewInvoiceCorrection, edit)).rejects.toMatchObject(invalid);
  await expect(
    execute(db, actor, correctInvoice, { ...edit, requestId: randomUUID() })
  ).rejects.toMatchObject(invalid);
});
