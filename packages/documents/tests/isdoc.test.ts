import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  calculateDraftTotals,
  copyCustomer,
  copySupplier,
  type Invoice,
  type InvoiceLine,
} from "@cinkbot/core/invoice";
import { defaultSupplierSettings } from "@cinkbot/core/supplier";
import { invoiceCsv, invoiceIsdoc, InvoiceIsdocError, renderInvoiceHtml } from "../src/index.ts";

// The optional schema check uses the exact XML covered by these assertions.
function sample(name: string, invoice: Invoice) {
  const xml = invoiceIsdoc(invoice);
  const output = process.env.ISDOC_TEST_SAMPLES;
  if (output) writeFileSync(join(output, name + ".isdoc"), xml);
  return xml;
}

function item(vatRate: number, priceHalere = 10001, quantity = "1,5"): InvoiceLine {
  return {
    id: crypto.randomUUID(),
    sourceId: null,
    sourceVersion: null,
    name: "Návrh <&>",
    description: "První část\nZbytek",
    quantity,
    unit: 'h" & <ks>',
    priceHalere,
    vatRate,
  };
}

function issued(items: InvoiceLine[] = [item(21), item(12, 100, "2")]): Invoice {
  const organizationId = "test";
  const supplier = copySupplier(organizationId, {
    ...defaultSupplierSettings(organizationId, "A & B"),
    ico: "00123456",
    dic: "CZ00123456",
    street: "Ulice 12/34a",
    postalCode: "301 00",
    city: "Plzeň",
    registry: "Zápis v rejstříku",
    vatStatus: "payer",
    bankAccount: "123457/0710",
  });
  const customer = copyCustomer(organizationId, {
    organizationId,
    id: crypto.randomUUID(),
    version: 1,
    archived: false,
    name: "Zkušební dílna",
    ico: "",
    dic: "",
    street: "",
    city: "",
    postalCode: "",
    email: "billing@example.test",
    phone: "",
    note: "Private directory note",
  });
  return {
    id: crypto.randomUUID(),
    status: "issued",
    version: 4,
    number: "2026-001",
    variableSymbol: "0026001",
    issueDate: "2026-05-01",
    dueDate: "2026-05-15",
    taxDate: "2026-04-30",
    paymentMethod: "bank",
    bankAccountOverride: "19-2000145399/0800",
    orderNumber: "A&B",
    note: "⚙\r\nPoznámka </Note>",
    createdAt: "2026-05-01T10:00:00Z",
    updatedAt: "2026-05-01T11:00:00Z",
    issuedAt: "2026-05-01T11:00:00Z",
    supplier,
    customer,
    organizationId,
    items,
    totals: calculateDraftTotals(items),
  };
}

it("exports the original CZK amount and the chosen bank account, independent of later payments", () => {
  const invoice = issued();
  invoice.intro = "Práce & služby za duben";
  const xml = sample("invoice", invoice);
  expect(xml).toContain("<Note>Práce &amp; služby za duben\n⚙&#13;\nPoznámka &lt;/Note&gt;</Note>");
  expect(xml).toContain('<Invoice xmlns="http://isdoc.cz/namespace/2013" version="6.0.2">');
  expect(xml).toContain("<DocumentType>1</DocumentType>");
  expect(xml).toContain("<TaxPointDate>2026-04-30</TaxPointDate>");
  expect(xml).toContain("<PaymentMeansCode>42</PaymentMeansCode>");
  expect(xml).toContain("<PaymentDueDate>2026-05-15</PaymentDueDate>");
  expect(xml).toContain("<ID>19-2000145399</ID>");
  expect(xml).toContain("<BankCode>0800</BankCode>");
  expect(xml).toContain("<IBAN>CZ6508000000192000145399</IBAN>");
  expect(xml).toContain("<VariableSymbol>0026001</VariableSymbol>");
  expect(xml).not.toContain("<ID>123457</ID>");
  expect(xml).toContain("<TaxExclusiveAmount>152.02</TaxExclusiveAmount>");
  expect(xml).toContain("<TaxAmount>31.74</TaxAmount>");
  expect(xml).toContain("<PayableAmount>183.76</PayableAmount>");
  expect(xml).toContain("<PaidAmount>183.76</PaidAmount>");
  expect(xml).toContain("<PaidDepositsAmount>0.00</PaidDepositsAmount>");
  const partial = { ...invoice, settlement: { paidHalere: 10000, outstandingHalere: 8376 } };
  expect(invoiceIsdoc(partial)).toBe(xml);
});

it("keeps original numbers and leading zeroes but no import metadata in files", async () => {
  const invoice = {
    ...issued(),
    importedFrom: {
      source: "archivace",
      externalId: "private-import-id",
      numbering: "original" as const,
    },
    tags: [{ name: "private-tag", color: "#345678" }],
    number: "FB2026/001",
    variableSymbol: "0000123",
    settlement: {
      paymentVersion: 0,
      paidHalere: 0,
      outstandingHalere: 18376,
      overpaidHalere: 0,
      status: "unpaid" as const,
    },
  };
  const html = await renderInvoiceHtml({
    invoice,
    number: invoice.number,
    symbol: invoice.variableSymbol,
    totals: invoice.totals,
  });
  for (const body of [
    html,
    invoiceIsdoc(invoice),
    invoiceCsv([invoice], "csv"),
    invoiceCsv([invoice], "excel"),
  ]) {
    expect(body).toContain(invoice.number);
    expect(body).toContain(invoice.variableSymbol);
    expect(body).not.toMatch(/archivace|private-import-id|private-tag/);
  }
});

it("keeps signed discounts and a negative 0% rounding group on ordinary imported invoices", async () => {
  const invoice = issued([item(21, 10000, "1"), item(21, -501, "0,5"), item(0, -1, "1")]);
  invoice.importedFrom = { source: "archivace", externalId: "A", numbering: "original" };
  const xml = sample("discount", invoice);
  expect(xml).toContain("<DocumentType>1</DocumentType>");
  expect(xml).toContain("<UnitPrice>-5.01</UnitPrice>");
  expect(xml).toContain("<UnitPriceTaxInclusive>-6.0621</UnitPriceTaxInclusive>");
  expect(xml).toContain("<LineExtensionAmount>-2.51</LineExtensionAmount>");
  expect(xml).toContain("<LineExtensionTaxAmount>-0.53</LineExtensionTaxAmount>");
  expect(xml).toContain("<LineExtensionAmountTaxInclusive>-3.04</LineExtensionAmountTaxInclusive>");
  expect(xml).toContain("<TaxableAmount>-0.01</TaxableAmount>");
  expect(xml).toContain("<TaxExclusiveAmount>97.48</TaxExclusiveAmount>");
  expect(xml).toContain("<TaxAmount>20.47</TaxAmount>");
  expect(xml).toContain("<PayableAmount>117.95</PayableAmount>");
  const html = await renderInvoiceHtml({
    invoice,
    number: invoice.number,
    symbol: invoice.variableSymbol,
    totals: invoice.totals,
  });
  for (const amount of ["-5,01", "-2,51", "-0,01", "117,95"])
    expect(html).toContain(amount + "\u00a0Kč");
  const settlement = {
    status: "unpaid" as const,
    paymentVersion: 0,
    outstandingHalere: 11795,
    paidHalere: 0,
    overpaidHalere: 0,
  };
  const csv = invoiceCsv([{ ...invoice, settlement }], "csv");
  expect(csv).toContain('"97.48","20.47","117.95"');
  expect(csv).toContain('"-0.01","0.00","97.49","20.47"');
});

it("keeps the domestic account if the IBAN is unavailable and omits an unused symbol", () => {
  const invoice = issued();
  invoice.bankAccountOverride = null;
  invoice.supplier.fields.bankAccount = "123458/0710";
  invoice.variableSymbol = null;
  const xml = invoiceIsdoc(invoice);
  expect(xml).toContain("<ID>123458</ID>");
  expect(xml).toContain("<BankCode>0710</BankCode>");
  expect(xml).toContain("<IBAN></IBAN>");
  expect(xml).not.toContain("<VariableSymbol>");
});

it("keeps rounded line totals and tax groups, and encodes XML text and attributes safely", () => {
  const xml = invoiceIsdoc(issued());
  expect(xml.match(/<TaxSubTotal>/g)).toHaveLength(2);
  expect(xml).toContain("<TaxableAmount>150.02</TaxableAmount>");
  expect(xml).toContain(
    "<LineExtensionAmountTaxInclusive>181.52</LineExtensionAmountTaxInclusive>"
  );
  expect(xml).toContain("<UnitPriceTaxInclusive>121.0121</UnitPriceTaxInclusive>");
  expect(xml).toContain(
    '<InvoicedQuantity unitCode="h&quot; &amp; &lt;ks&gt;">1.5</InvoicedQuantity>'
  );
  expect(xml).toContain("<Description>Návrh &lt;&amp;&gt;</Description>");
  expect(xml).toContain("<Note>⚙&#13;\nPoznámka &lt;/Note&gt;</Note>");
  expect(xml).toContain("<SalesOrderID>A&amp;B</SalesOrderID>");
  expect(xml).toContain("<Name>A &amp; B</Name>");
  expect(xml).toContain("<StreetName>Ulice</StreetName>");
  expect(xml).toContain("<BuildingNumber>12/34a</BuildingNumber>");
  expect(xml).toContain("<PartyIdentification><ID></ID></PartyIdentification>");
  expect(xml).toContain("<ElectronicMail>billing@example.test</ElectronicMail>");
  expect(xml).not.toContain("Private directory note");
});

it.each(["nonpayer", "identified"] as const)(
  "exports a domestic %s cash invoice without inventing a receipt",
  (status) => {
    const invoice = issued([item(0, 1, "9007199254740991")]);
    invoice.supplier.fields.vatStatus = status;
    if (status === "nonpayer") invoice.supplier.fields.dic = "";
    invoice.paymentMethod = "cash";
    const xml = invoiceIsdoc(invoice);
    expect(xml).toContain("<PaymentMeansCode>10</PaymentMeansCode>");
    expect(xml).not.toContain("<Details>");
    expect(xml).not.toContain("<TaxPointDate>");
    expect(xml).not.toContain("<VATApplicable>true");
    expect(xml.match(/<VATApplicable>false/g)).toHaveLength(3);
    expect(xml).toContain("<PayableAmount>90071992547409.91</PayableAmount>");
  }
);

it("assigns a stable document UUID per revision and profile", () => {
  const invoice = issued();
  const id = (record: Invoice) => invoiceIsdoc(record).match(/<UUID>(.+)<\/UUID>/)?.[1];
  expect(id(invoice)).toMatch(
    /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
  );
  expect(id(structuredClone(invoice))).toBe(id(invoice));
  expect(id({ ...invoice, version: 5 })).not.toBe(id(invoice));
  expect(id({ ...invoice, organizationId: "another" })).not.toBe(id(invoice));
});

it("rejects drafts, invalid XML characters, and amounts that differ from the issued snapshot", () => {
  const invoice = issued();
  expect(() => invoiceIsdoc({ ...invoice, status: "draft" })).toThrow(InvoiceIsdocError);
  expect(() => invoiceIsdoc({ ...invoice, note: "Bad\u0001text" })).toThrow(InvoiceIsdocError);
  invoice.totals.netHalere++;
  expect(() => invoiceIsdoc(invoice)).toThrow(InvoiceIsdocError);
});

it("references the exact original revision and exports credit magnitudes per ISDOC 6.0.2", () => {
  const original = issued([item(21, 2, "2"), item(12, 100, "1")]);
  original.number = "2026-001 & <A>";
  const uuid = sample("original", original).match(/<UUID>(.+)<\/UUID>/)![1];
  const [first, second] = original.items;
  const credit = issued([{ ...first, quantity: "1", unit: "" }, second]);
  credit.number = "2026-002";
  credit.note = "";
  credit.credit = {
    originalId: original.id,
    originalNumber: original.number,
    originalVersion: original.version,
    reason: "Vrácení </Note> & sleva",
    lines: [
      { id: second.id, netHalere: 100, vatHalere: 12, grossHalere: 112 },
      // The first 0.02 of a 0.04 CZK sale reverses the only haléř of VAT.
      { id: first.id, netHalere: 2, vatHalere: 1, grossHalere: 3 },
    ],
  };
  credit.totals = { netHalere: -102, vatHalere: -13, grossHalere: -115 };
  const xml = sample("credit", credit);
  expect(xml).toContain("<DocumentType>2</DocumentType>");
  expect(xml).toContain("<ID>2026-002</ID>");
  expect(xml).toContain("<TaxPointDate>2026-04-30</TaxPointDate>");
  expect(xml).toContain("<Note>Vrácení &lt;/Note&gt; &amp; sleva</Note>");
  expect(xml).toContain("<OriginalDocumentReferences>");
  expect(xml).toContain('<OriginalDocumentReference id="original">');
  expect(xml).toContain("<ID>2026-001 &amp; &lt;A&gt;</ID>");
  expect(xml).toContain(`<UUID>${uuid}</UUID>`);
  expect(xml).toContain(`<OriginalDocumentReference ref="original"><LineID>${first.id}</LineID>`);
  expect(xml).toContain("<LineExtensionTaxAmount>0.01</LineExtensionTaxAmount>");
  expect(xml).toContain("<DifferenceTaxInclusiveAmount>0.03</DifferenceTaxInclusiveAmount>");
  expect(xml).toContain("<TaxExclusiveAmount>1.02</TaxExclusiveAmount>");
  expect(xml).toContain("<TaxAmount>0.13</TaxAmount>");
  expect(xml).toContain("<PayableAmount>1.15</PayableAmount>");
  expect(xml).not.toMatch(/<Payment|<VariableSymbol|<PaidAmount|<IBAN|>-\d/);

  credit.credit.lines[0].id = first.id;
  expect(() => invoiceIsdoc(credit)).toThrow(InvoiceIsdocError);
});

it("exports a non-payer cancellation without VAT or payment details and requires a reference", () => {
  const invoice = issued([item(0, 1, "1")]);
  invoice.supplier.fields.vatStatus = "nonpayer";
  invoice.supplier.fields.dic = "";
  invoice.taxDate = "";
  invoice.note = "";
  invoice.credit = {
    originalId: crypto.randomUUID(),
    originalNumber: "2025-099",
    originalVersion: 1,
    reason: "Storno objednávky",
    lines: [{ id: invoice.items[0].id, netHalere: 1, vatHalere: 0, grossHalere: 1 }],
  };
  invoice.totals = { netHalere: -1, vatHalere: 0, grossHalere: -1 };
  const xml = sample("cancellation", invoice);
  expect(xml).toContain("<DocumentType>2</DocumentType>");
  expect(xml).toContain("<PayableAmount>0.01</PayableAmount>");
  expect(xml).not.toMatch(/<VATApplicable>true|<TaxPointDate>|<PaymentMeans>/);
  invoice.credit.originalNumber = "";
  expect(() => invoiceIsdoc(invoice)).toThrow(InvoiceIsdocError);
});
