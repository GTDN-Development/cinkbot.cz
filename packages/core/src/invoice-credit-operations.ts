import { and, desc, eq } from "drizzle-orm";
import { invoice } from "@cinkbot/db";
import {
  calculateLineTotals,
  creditLineTotals,
  hasNegativeLines,
  invoiceRecord,
  invoiceLine,
  type CreditNoteInput,
  type Invoice,
} from "./invoice.ts";
import { OperationError, type Transaction } from "./operations.ts";
import { pragueToday } from "./supplier-operations.ts";

type Credit = NonNullable<Invoice["credit"]>;

// Keep the source's numbered revision intact. Each return is calculated
// against the remaining line amounts, including the original VAT rounding.
export async function creditDetails(tx: Transaction, original: Invoice, count: number) {
  const amounts = new Map(
    original.items.map((item) => [item.id, { id: item.id, ...calculateLineTotals(item) }])
  );
  const rows = count
    ? await tx
        .select({
          id: invoice.id,
          number: invoice.number,
          issueDate: invoice.issueDate,
          grossHalere: invoice.grossHalere,
          credit: invoice.credit,
        })
        .from(invoice)
        .where(
          and(
            eq(invoice.organizationId, original.organizationId),
            eq(invoice.creditOfId, original.id)
          )
        )
        .orderBy(desc(invoice.issuedAt), desc(invoice.id))
    : [];
  if (rows.length !== count) throw new OperationError("conflict");
  const credits = rows.map((row) => {
    const credit = invoiceRecord.shape.credit.unwrap().parse(row.credit);
    if (credit.originalVersion !== original.version) throw new OperationError("conflict");
    for (const line of credit.lines) {
      const current = amounts.get(line.id);
      if (!current) throw new OperationError("conflict");
      current.netHalere -= line.netHalere;
      current.vatHalere -= line.vatHalere;
      current.grossHalere -= line.grossHalere;
    }
    return {
      id: row.id,
      number: row.number!,
      issueDate: row.issueDate!,
      reason: credit.reason,
      grossHalere: row.grossHalere,
    };
  });
  // A discount may not belong to a particular item or even share its VAT rate.
  // Never offer a credit for the pre-discount balance.
  return { credits, creditable: hasNegativeLines(original) ? [] : [...amounts.values()] };
}

export function creditContents(
  original: Invoice,
  available: Credit["lines"],
  input: Pick<CreditNoteInput, "issueDate" | "taxDate" | "reason" | "lines">
) {
  const invalid = (field: string, code: string) =>
    new OperationError("invalid_input", [{ field, code }]);
  if (hasNegativeLines(original)) throw invalid("lines", "negative_invoice_lines");
  const { issueDate, taxDate, reason } = input;
  const payer = original.supplier.fields.vatStatus === "payer";
  if (issueDate < original.issueDate) throw invalid("issueDate", "before_original");
  if (issueDate > pragueToday()) throw invalid("issueDate", "future_date");
  if (!payer && taxDate) throw invalid("taxDate", "not_applicable");
  if (payer && !taxDate) throw invalid("taxDate", "required");
  if (payer && taxDate < (original.taxDate || original.issueDate))
    throw invalid("taxDate", "before_original");
  if (taxDate > issueDate) throw invalid("taxDate", "after_issue_date");

  // Error paths refer to the caller's line order, even though documents
  // preserve the order of the original invoice.
  const selected = new Map<string, { amount: number; index: number }>();
  for (const [index, line] of input.lines.entries()) {
    if (selected.has(line.id)) throw invalid(`lines.${index}.id`, "duplicate");
    selected.set(line.id, { amount: line.netHalere, index });
  }
  const credit: Credit = {
    originalId: original.id,
    originalNumber: original.number!,
    originalVersion: original.version,
    reason,
    lines: [],
  };
  const items: Invoice["items"] = [];
  const totals = { netHalere: 0, vatHalere: 0, grossHalere: 0 };
  for (const [index, item] of original.items.entries()) {
    const line = selected.get(item.id);
    if (!line) continue;
    selected.delete(item.id);
    const { amount } = line;
    const remaining = available[index];
    if (amount > remaining.netHalere)
      throw invalid(`lines.${line.index}.netHalere`, "exceeds_creditable");
    const delta = creditLineTotals(remaining, amount, item.vatRate);
    credit.lines.push({ id: item.id, ...delta });
    totals.netHalere -= delta.netHalere;
    totals.vatHalere -= delta.vatHalere;
    totals.grossHalere -= delta.grossHalere;
    if (amount === calculateLineTotals(item).netHalere) {
      items.push(item);
    } else {
      // Partial credits specify a discount in CZK, not a fictional quantity returned.
      if (!invoiceLine.shape.priceHalere.safeParse(amount).success)
        throw invalid(`lines.${line.index}.netHalere`, "too_big");
      items.push({ ...item, quantity: "1", unit: "", priceHalere: amount });
    }
  }
  const [unmatched] = selected.values();
  if (unmatched) throw invalid(`lines.${unmatched.index}.id`, "unknown_item");
  return { credit, items, totals };
}
