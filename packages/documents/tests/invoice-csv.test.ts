import { expect, it } from "vitest";
import {
  calculateDraftTotals,
  copySupplier,
  type Invoice,
  type InvoiceSettlement,
} from "@cinkbot/core/invoice";
import { defaultSupplierSettings } from "@cinkbot/core/supplier";
import { invoiceCsv } from "../src/invoice-csv.ts";

function item(priceHalere: number, vatRate: number, quantity = "1") {
  return {
    id: crypto.randomUUID(),
    sourceId: null,
    sourceVersion: null,
    name: "Konzultace",
    description: "",
    unit: "hod",
    quantity,
    priceHalere,
    vatRate,
  };
}

function issued(
  items: Invoice["items"] = [item(10001, 21)]
): Invoice & { settlement: InvoiceSettlement } {
  const organizationId = "test";
  const supplier = copySupplier(organizationId, {
    ...defaultSupplierSettings(organizationId, "Test dodavatele"),
    ico: "00123456",
    vatStatus: "payer",
    dic: "CZ00123456",
    street: "Ulice 1",
    city: "Plzeň",
    postalCode: "301 00",
    bankAccount: "123457/0710",
  });
  const at = "2026-03-01T10:00:00.000Z";
  const totals = calculateDraftTotals(items);
  return {
    organizationId,
    id: crypto.randomUUID(),
    version: 3,
    number: "2026-001",
    variableSymbol: "2026001",
    status: "issued",
    supplier,
    customer: {
      kind: "customer",
      organizationId,
      sourceId: crypto.randomUUID(),
      sourceVersion: 1,
      fields: {
        name: 'Test, "Odběratel"; s.r.o.',
        ico: "00001234",
        dic: "",
        street: "Náměstí 5",
        city: "Praha",
        postalCode: "11000",
        phone: "+420000000000",
        email: "private@example.test",
      },
    },
    issueDate: "2026-03-01",
    taxDate: "2026-02-28",
    dueDate: "2026-03-15",
    createdAt: at,
    issuedAt: at,
    updatedAt: at,
    paymentMethod: "bank",
    bankAccountOverride: "19-2000145399/0800",
    items,
    totals,
    note: "Not part of the summary",
    orderNumber: "007",
    settlement: {
      paymentVersion: 0,
      paidHalere: 0,
      outstandingHalere: totals.grossHalere,
      overpaidHalere: 0,
      status: "unpaid",
    },
  };
}

it("exports document snapshots and exact current balances without pulling in contact details", () => {
  const invoice = issued();
  invoice.settlement = {
    paymentVersion: 1,
    paidHalere: 1_000,
    outstandingHalere: 11_101,
    overpaidHalere: 0,
    status: "partial",
  };
  const csv = invoiceCsv([invoice], "csv");
  expect(csv.startsWith('"Číslo faktury","Verze","Variabilní symbol","Číslo objednávky"')).toBe(
    true
  );
  const [header, data, end] = csv.split("\r\n");
  expect(header).toContain(
    '"Uhrazeno při exportu","Zbývá uhradit při exportu","Přeplatek při exportu"'
  );
  expect(data).toBe(
    '"2026-001","3","2026001","007","2026-03-01","2026-02-28","2026-03-15",' +
      '"Test, ""Odběratel""; s.r.o.","00001234","","Náměstí 5","Praha","11000",' +
      '"Test dodavatele","00123456","CZ00123456","Ulice 1","Plzeň","301 00","Plátce DPH",' +
      '"CZK","100.01","21.00","121.01","Převodem","19-2000145399/0800",' +
      '"Část uhrazena","10.00","111.01","0.00","100.01","21.00"'
  );
  expect(end).toBe("");
});

it("uses the Excel dialect and keeps historical tax rates and per-line rounding", () => {
  // Two 0.02 CZK lines have zero VAT each, while 21% of 0.04 would round to 0.01.
  const payer = issued([item(2, 21), item(51, 15, "1,5"), item(2, 21), item(1, 0)]);
  const nonpayer = issued([item(1000, 0)]);
  nonpayer.number = "2026-002";
  nonpayer.supplier.fields.vatStatus = "nonpayer";
  nonpayer.paymentMethod = "cash";
  nonpayer.variableSymbol = null;
  nonpayer.settlement = {
    paymentVersion: 2,
    paidHalere: 1_200,
    outstandingHalere: 0,
    overpaidHalere: 200,
    status: "overpaid",
  };
  const rows = invoiceCsv([payer, nonpayer], "excel").split("\r\n");
  expect(rows).toHaveLength(4);
  expect(rows[0].startsWith('\uFEFF"Číslo faktury";"Verze"')).toBe(true);
  expect(
    rows[0].endsWith(
      '"Základ DPH 0 %";"DPH 0 %";"Základ DPH 15 %";"DPH 15 %";"Základ DPH 21 %";"DPH 21 %"'
    )
  ).toBe(true);
  expect(rows[1]).toContain('"CZK";"0,82";"0,12";"0,94"');
  expect(rows[1].endsWith('"0,01";"0,00";"0,77";"0,12";"0,04";"0,00"')).toBe(true);
  expect(rows[2].startsWith('"2026-002";"3";"";"007";"2026-03-01";"";')).toBe(true);
  expect(rows[2].endsWith('"Hotově";"";"Přeplatek";"12,00";"0,00";"2,00";"";"";"";"";"";""')).toBe(
    true
  );
});

it("guards formula characters after invisible prefixes and escapes delimiters in both dialects", () => {
  const invoice = issued();
  invoice.supplier.fields.name = "\u200b\t ＝2+2";
  invoice.orderNumber = '=1+2",@SUM(1);"+3';
  for (const dialect of ["csv", "excel"] as const) {
    const text = invoiceCsv([invoice], dialect);
    expect(text).toContain(`"'\u200b\t ＝2+2"`);
    expect(text).toContain(`"'=1+2"",@SUM(1);""+3"`);
  }
});

it("retains the last haléř at the safe integer limit and rejects drafts", () => {
  const invoice = issued([item(1, 0, String(Number.MAX_SAFE_INTEGER))]);
  expect(invoiceCsv([invoice], "csv")).toContain('"90071992547409.91"');
  invoice.status = "draft";
  expect(() => invoiceCsv([invoice], "csv")).toThrow("issued invoice");
});

it("links credits to original revisions and keeps numeric minus signs separate from text", () => {
  const original = issued([item(2, 21, "2")]);
  original.settlement = {
    ...original.settlement,
    status: "partial",
    creditedHalere: 3,
    outstandingHalere: 2,
  };
  const credit = issued([{ ...original.items[0], quantity: "1" }]);
  credit.number = "2026-002";
  credit.credit = {
    originalId: original.id,
    originalNumber: original.number!,
    originalVersion: original.version,
    reason: '-1+2,"test"',
    lines: [{ id: credit.items[0].id, netHalere: 2, vatHalere: 1, grossHalere: 3 }],
  };
  credit.totals = { netHalere: -2, vatHalere: -1, grossHalere: -3 };
  credit.settlement = { ...credit.settlement, status: "credited", outstandingHalere: 0 };

  const [header, invoice, note] = invoiceCsv([original, credit], "csv").split("\r\n");
  expect(header).toContain(
    '"Typ dokladu","Původní faktura","Verze původní faktury","Důvod opravy"'
  );
  expect(invoice).toContain('"Faktura","","","","0.03","0.04","0.01"');
  expect(note).toContain('"CZK","-0.02","-0.01","-0.03","","","Dobropisováno"');
  expect(note).toContain(
    '"Opravný daňový doklad","2026-001","3","\'-1+2,""test""","","-0.02","-0.01"'
  );
  expect(note).not.toMatch(/2026001|19-2000145399|Převodem|2026-03-15/);
  expect(invoiceCsv([credit], "excel")).toContain('"CZK";"-0,02";"-0,01";"-0,03"');
  expect(invoiceCsv([original], "csv")).toContain('"Dobropisováno při exportu"');
});
