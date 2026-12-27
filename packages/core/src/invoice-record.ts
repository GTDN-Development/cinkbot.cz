import type { invoice } from "@cinkbot/db";
import { invoiceRecord, type InvoiceInput } from "./invoice.ts";
import { foldInvoice } from "./search-queries.ts";

// Only return public invoice values. Search tokens and sequence internals stay in the database.
export function toRecord(row: typeof invoice.$inferSelect) {
  const {
    customerId: _,
    recurringId: _recurringId,
    recurringDate: _recurringDate,
    currency: _currency,
    seriesYear: _seriesYear,
    numberCorrected: _numberCorrected,
    sequence,
    importSource,
    importId,
    searchText: _search,
    creditOfId: _original,
    creditVersion: _creditVersion,
    creditedHalere: _credited,
    lockedAt: _lockedAt,
    lockVersion: _lockVersion,
    credit,
    netHalere,
    vatHalere,
    grossHalere,
    ...fields
  } = row;
  return invoiceRecord.parse({
    ...fields,
    ...(credit ? { credit } : {}),
    ...(importSource && importId
      ? {
          importedFrom: {
            source: importSource,
            externalId: importId,
            numbering: sequence === null ? "original" : "automatic",
          },
        }
      : {}),
    // Older issued documents keep their original, unversioned rendering.
    appearance: row.appearance ?? undefined,
    status: row.number === null ? "draft" : "issued",
    issueDate: row.issueDate ?? "",
    dueDate: row.dueDate ?? "",
    taxDate: row.taxDate ?? "",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    issuedAt: row.issuedAt?.toISOString() ?? null,
    totals: { netHalere, vatHalere, grossHalere },
  });
}

export function searchText(
  input: InvoiceInput,
  number: string | null,
  symbol: string | null,
  grossHalere: number
) {
  const digits = String(Math.abs(grossHalere)).padStart(3, "0");
  const price = digits.slice(0, -2) + "." + digits.slice(-2);
  return foldInvoice(
    [
      number,
      symbol,
      input.customer?.fields.name,
      input.customer?.fields.ico,
      input.orderNumber,
      ...input.items.map((item) => item.name),
      price,
      price.replace(".", ","),
      price.replace(/\B(?=(\d{3})+\.)/g, " ").replace(".", ","),
    ].join(" ")
  );
}
