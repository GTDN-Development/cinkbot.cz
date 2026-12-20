import {
  calculateLineTotals,
  creditVatTotals,
  totalsByVatRate,
  type DraftTotals,
  type Invoice,
  type InvoiceLine,
} from "@cinkbot/core/invoice";

export function documentVatTotals(invoice: Pick<Invoice, "items" | "credit">) {
  return invoice.credit ? creditVatTotals(invoice) : totalsByVatRate(invoice.items);
}

// A partial credit can carry the last haléř of the original line's VAT.
// Always use the issued allocation, even when the items have been reordered.
export function documentLineTotals(item: InvoiceLine, credit: Invoice["credit"]): DraftTotals {
  if (!credit) return calculateLineTotals(item);
  const line = credit.lines.find((line) => line.id === item.id);
  if (!line) throw new Error("Missing credit line.");
  return {
    netHalere: -line.netHalere,
    vatHalere: -line.vatHalere,
    grossHalere: -line.grossHalere,
  };
}
