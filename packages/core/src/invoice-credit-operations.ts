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
  input: CreditNoteInput
) {
  if (hasNegativeLines(original))
    throw new OperationError("invalid_input", [{ field: "lines", code: "negative_invoice_lines" }]);
  const { issueDate, taxDate, reason } = input;
  const payer = original.supplier.fields.vatStatus === "payer";
  if (
    issueDate < original.issueDate ||
    issueDate > pragueToday() ||
    (payer
      ? !taxDate || taxDate < (original.taxDate || original.issueDate) || taxDate > issueDate
      : !!taxDate)
  )
    throw new OperationError("invalid_input");

  const selected = new Map(input.lines.map((line) => [line.id, line.netHalere]));
  if (selected.size !== input.lines.length) throw new OperationError("invalid_input");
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
    const amount = selected.get(item.id);
    if (!amount) continue;
    const remaining = available[index];
    if (amount > remaining.netHalere) throw new OperationError("invalid_input");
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
        throw new OperationError("invalid_input");
      items.push({ ...item, quantity: "1", unit: "", priceHalere: amount });
    }
  }
  if (items.length !== selected.size) throw new OperationError("invalid_input");
  return { credit, items, totals };
}
