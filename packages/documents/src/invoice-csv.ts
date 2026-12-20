import {
  invoiceBankAccount,
  totalsByVatRate,
  type Invoice,
  type InvoiceSettlement,
} from "@cinkbot/core/invoice";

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
};

function cell(value: string) {
  // Spreadsheet readers can ignore leading whitespace and invisible characters.
  const formula = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(value);
  return '"' + (formula ? "'" : "") + value.replaceAll('"', '""') + '"';
}

function party(fields: NonNullable<Invoice["customer"]>["fields"]) {
  return [fields.name, fields.ico, fields.dic, fields.street, fields.city, fields.postalCode];
}

export function invoiceCsv(rows: readonly Row[], dialect: "csv" | "excel"): string {
  const excel = dialect === "excel";
  const line = (values: string[]) => values.map(cell).join(excel ? ";" : ",") + "\r\n";
  function amount(halere: number) {
    // Dividing by 100 first would lose precision for large invoices.
    const digits = String(halere).padStart(3, "0");
    return digits.slice(0, -2) + (excel ? "," : ".") + digits.slice(-2);
  }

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
    ...rates.flatMap((rate) => [`Základ DPH ${rate} %`, `DPH ${rate} %`]),
  ];
  const output = [excel ? "\uFEFF" : "", line(header)];
  for (const invoice of rows) {
    if (invoice.status !== "issued" || !invoice.number || !invoice.customer) {
      throw new Error("Expected an issued invoice with a customer.");
    }
    const { supplier, customer, settlement, totals } = invoice;
    const bank = invoice.paymentMethod === "bank";
    const groups = new Map(
      supplier.fields.vatStatus === "payer"
        ? totalsByVatRate(invoice.items).map((group) => [group.rate, group])
        : []
    );
    output.push(
      line([
        invoice.number,
        String(invoice.version),
        invoice.variableSymbol ?? "",
        invoice.orderNumber,
        invoice.issueDate,
        invoice.supplier.fields.vatStatus === "payer" ? invoice.taxDate : "",
        invoice.dueDate,
        ...party(customer.fields),
        ...party(supplier.fields),
        vatStatus[supplier.fields.vatStatus],
        "CZK",
        amount(totals.netHalere),
        amount(totals.vatHalere),
        amount(totals.grossHalere),
        bank ? "Převodem" : "Hotově",
        bank ? invoiceBankAccount(invoice) : "",
        paymentStatus[settlement.status],
        amount(settlement.paidHalere),
        amount(settlement.outstandingHalere),
        amount(settlement.overpaidHalere),
        ...rates.flatMap((rate) => {
          const group = groups.get(rate);
          return group ? [amount(group.netHalere), amount(group.vatHalere)] : ["", ""];
        }),
      ])
    );
  }
  return output.join("");
}
