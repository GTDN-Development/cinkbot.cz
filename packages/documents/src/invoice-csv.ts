import {
  creditTitle,
  invoiceBankAccount,
  type Invoice,
  type InvoiceSettlement,
} from "@cinkbot/core/invoice";
import { documentVatTotals } from "./amounts.ts";

type Row = Invoice & { settlement: InvoiceSettlement };

const vatStatus = {
  payer: "Plátce DPH",
  nonpayer: "Neplátce DPH",
  identified: "Identifikovaná osoba",
};
const paymentStatus = {
  unpaid: "Neuhrazeno",
  partial: "Část uhrazena",
  paid: "Uhrazeno",
  overpaid: "Přeplatek",
  credited: "Dobropisováno",
};

function cell(value: string | number, excel: boolean) {
  // Only amounts generated from integer haléře can carry a numeric minus sign.
  if (typeof value === "number") {
    const sign = value < 0 ? "-" : "";
    const digits = String(Math.abs(value)).padStart(3, "0");
    return '"' + sign + digits.slice(0, -2) + (excel ? "," : ".") + digits.slice(-2) + '"';
  }
  // Spreadsheet readers can ignore leading whitespace and invisible characters.
  const formula = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(value);
  return '"' + (formula ? "'" : "") + value.replaceAll('"', '""') + '"';
}

function party(fields: NonNullable<Invoice["customer"]>["fields"]) {
  return [fields.name, fields.ico, fields.dic, fields.street, fields.city, fields.postalCode];
}

export function invoiceCsv(rows: readonly Row[], dialect: "csv" | "excel"): string {
  const excel = dialect === "excel";
  const line = (values: (string | number)[]) =>
    values.map((value) => cell(value, excel)).join(excel ? ";" : ",") + "\r\n";
  const withCredits = rows.some((row) => row.credit || row.settlement.creditedHalere);

  // Keep the main columns stable. Append only the VAT rates present in the
  // selection. A non-payer's invoice is distinct from a payer's zero-rate sale.
  const used = new Set<number>();
  for (const invoice of rows) {
    if (invoice.supplier.fields.vatStatus === "payer") {
      for (const item of invoice.items) used.add(item.vatRate);
    }
  }
  const rates = [...used].sort((a, b) => a - b);
  const header = [
    "Číslo faktury",
    "Verze",
    "Variabilní symbol",
    "Číslo objednávky",
    "Datum vystavení",
    "DUZP",
    "Datum splatnosti",
    "Odběratel",
    "IČO odběratele",
    "DIČ odběratele",
    "Ulice odběratele",
    "Obec odběratele",
    "PSČ odběratele",
    "Dodavatel",
    "IČO dodavatele",
    "DIČ dodavatele",
    "Ulice dodavatele",
    "Obec dodavatele",
    "PSČ dodavatele",
    "Režim DPH dodavatele",
    "Měna",
    "Celkem bez DPH",
    "DPH celkem",
    "Celkem s DPH",
    "Způsob úhrady",
    "Bankovní účet",
    "Stav úhrady při exportu",
    "Uhrazeno při exportu",
    "Zbývá uhradit při exportu",
    "Přeplatek při exportu",
    ...(withCredits
      ? [
          "Typ dokladu",
          "Původní faktura",
          "Verze původní faktury",
          "Důvod opravy",
          "Dobropisováno při exportu",
        ]
      : []),
    ...rates.flatMap((rate) => [`Základ DPH ${rate} %`, `DPH ${rate} %`]),
  ];
  const output = [excel ? "\uFEFF" : "", line(header)];
  for (const invoice of rows) {
    if (invoice.status !== "issued" || !invoice.number || !invoice.customer) {
      throw new Error("Expected an issued invoice with a customer.");
    }
    const { supplier, customer, settlement, totals, credit } = invoice;
    const payer = supplier.fields.vatStatus === "payer";
    const bank = !credit && invoice.paymentMethod === "bank";
    const groups = new Map(
      payer ? documentVatTotals(invoice).map((group) => [group.rate, group]) : []
    );
    output.push(
      line([
        invoice.number,
        String(invoice.version),
        credit ? "" : (invoice.variableSymbol ?? ""),
        invoice.orderNumber,
        invoice.issueDate,
        payer ? invoice.taxDate : "",
        credit ? "" : invoice.dueDate,
        ...party(customer.fields),
        ...party(supplier.fields),
        vatStatus[supplier.fields.vatStatus],
        "CZK",
        totals.netHalere,
        totals.vatHalere,
        totals.grossHalere,
        credit ? "" : bank ? "Převodem" : "Hotově",
        bank ? invoiceBankAccount(invoice) : "",
        settlement.status === "credited" && !payer
          ? "Stornováno"
          : paymentStatus[settlement.status],
        credit ? "" : settlement.paidHalere,
        credit ? "" : settlement.outstandingHalere,
        credit ? "" : settlement.overpaidHalere,
        ...(withCredits
          ? [
              credit ? creditTitle(invoice) : "Faktura",
              credit?.originalNumber ?? "",
              credit ? String(credit.originalVersion) : "",
              credit?.reason ?? "",
              credit ? "" : (settlement.creditedHalere ?? 0),
            ]
          : []),
        ...rates.flatMap<string | number>((rate) => {
          const group = groups.get(rate);
          return group ? [group.netHalere, group.vatHalere] : ["", ""];
        }),
      ])
    );
  }
  return output.join("");
}
