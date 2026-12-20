import type { DashboardPeriod } from "@cinkbot/core/dashboard";

const cs = new Intl.NumberFormat("cs-CZ");

// Sums can exceed the safe range of a single invoice. Keep integer precision
// for every displayed amount, including the table corresponding to the chart.
export function amount(halere: string) {
  const negative = halere.startsWith("-");
  const digits = (negative ? halere.slice(1) : halere).padStart(3, "0");
  const whole = cs.format(BigInt(digits.slice(0, -2)));
  const fraction = digits.slice(-2);
  return (negative ? "-" : "") + whole + (fraction === "00" ? "" : "," + fraction) + "\u00a0Kč";
}

export function count(n: number, one: string, few: string, many: string) {
  return cs.format(n) + " " + (n === 1 ? one : n >= 2 && n <= 4 ? few : many);
}

export const invoices = (n: number) => count(n, "faktura", "faktury", "faktur");
export const documents = (n: number) => count(n, "doklad", "doklady", "dokladů");
export const customers = (n: number) => count(n, "kontakt", "kontakty", "kontaktů");
export const payments = (n: number) => count(n, "platba", "platby", "plateb");

export function sum(rows: DashboardPeriod[]) {
  let invoiced = 0n,
    received = 0n,
    invoiceCount = 0,
    paymentCount = 0;
  for (const row of rows) {
    invoiced += BigInt(row.invoicedHalere);
    received += BigInt(row.receivedHalere);
    invoiceCount += row.invoiceCount;
    paymentCount += row.paymentCount;
  }
  return {
    invoicedHalere: String(invoiced),
    receivedHalere: String(received),
    invoiceCount,
    paymentCount,
  };
}

export const months = [
  "Leden",
  "Únor",
  "Březen",
  "Duben",
  "Květen",
  "Červen",
  "Červenec",
  "Srpen",
  "Září",
  "Říjen",
  "Listopad",
  "Prosinec",
];
export const shortMonths = [
  "Led",
  "Úno",
  "Bře",
  "Dub",
  "Kvě",
  "Čvn",
  "Čvc",
  "Srp",
  "Zář",
  "Říj",
  "Lis",
  "Pro",
];
