import type { Invoice } from "./invoice.ts";
import type { DraftTotals } from "./draft-totals.ts";

export function creditTitleForVatStatus(status: Invoice["supplier"]["fields"]["vatStatus"]) {
  return status === "payer" ? "Opravný daňový doklad" : "Storno faktura";
}

export function creditTitle(invoice: Pick<Invoice, "supplier">) {
  return creditTitleForVatStatus(invoice.supplier.fields.vatStatus);
}

export function invoiceFilePrefix(invoice: Pick<Invoice, "supplier" | "credit">) {
  if (!invoice.credit) return "faktura-";
  return invoice.supplier.fields.vatStatus === "payer" ? "dobropis-" : "storno-";
}

// Subtract the VAT on what remains. Rounding each independent credit instead
// would leave a stray haléř (or credit too much tax) after several small returns.
export function creditLineTotals(
  remaining: Pick<DraftTotals, "netHalere" | "vatHalere">,
  netHalere: number,
  vatRate: number
): DraftTotals {
  if (!Number.isSafeInteger(netHalere) || netHalere < 0 || netHalere > remaining.netHalere)
    throw new RangeError("Invalid credit amount");
  const left = BigInt(remaining.netHalere - netHalere);
  const vatHalere = remaining.vatHalere - Number((left * BigInt(vatRate) + 50n) / 100n);
  return { netHalere, vatHalere, grossHalere: netHalere + vatHalere };
}

export function creditVatTotals(invoice: Pick<Invoice, "items" | "credit">) {
  const groups = new Map<number, DraftTotals & { rate: number }>();
  const rates = new Map(invoice.items.map((item) => [item.id, item.vatRate]));
  for (const line of invoice.credit?.lines ?? []) {
    const rate = rates.get(line.id);
    if (rate === undefined) throw new RangeError("Missing original VAT rate");
    const group = groups.get(rate) ?? { rate, netHalere: 0, vatHalere: 0, grossHalere: 0 };
    group.netHalere -= line.netHalere;
    group.vatHalere -= line.vatHalere;
    group.grossHalere -= line.grossHalere;
    groups.set(rate, group);
  }
  return [...groups.values()].sort((a, b) => a.rate - b.rate);
}
