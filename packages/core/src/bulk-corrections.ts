import { createHash, randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { invoice } from "@cinkbot/db";
import {
  bulkApproval,
  bulkPageSize,
  bulkPreview,
  bulkSelection,
  type BillingField,
  type BulkPreview,
} from "./accounting.ts";
import { invoiceBankAccount, invoiceInput, invoiceIssues } from "./invoice.ts";
import { correctSupplierSnapshot, toRecord } from "./invoice-operations.ts";
import { paymentTotals } from "./invoice-payment-operations.ts";
import { invoiceTagFilter } from "./invoice-tag-operations.ts";
import { defineOperation, OperationError, type Transaction } from "./operations.ts";
import { readBillingProfile } from "./supplier-operations.ts";
import type { SupplierSettings } from "./supplier.ts";

type Row = typeof invoice.$inferSelect;
type Selection = z.output<typeof bulkSelection>;
type Balance = { paidHalere: number; paymentVersion: number };
const editable = z.object(invoiceInput.shape);
function candidate(
  row: Row,
  supplier: Pick<SupplierSettings, BillingField | "version">,
  input: Selection,
  balance?: Balance
) {
  const { fields, overrides } = input;
  const saved = toRecord(row);
  const review: BulkPreview["items"][number] = {
    id: row.id,
    version: row.version,
    lockVersion: row.lockVersion,
    number: saved.number!,
    issueDate: saved.issueDate,
    customer: saved.customer?.fields.name ?? "",
    excluded: null,
    changes: [],
  };
  if (row.creditOfId)
    review.excluded = saved.supplier.fields.vatStatus === "payer" ? "credit" : "cancellation";
  else if (row.creditVersion) review.excluded = "credited";
  else if (row.lockedAt) review.excluded = "locked";
  else if (fields.includes("bankAccount")) {
    if (row.paymentMethod !== "bank") review.excluded = "not_bank";
    else if (!balance || row.grossHalere <= 0 || balance.paidHalere !== row.grossHalere)
      review.excluded = "not_paid";
  }
  if (review.excluded) return { review };

  const refreshed = { ...saved.supplier.fields };
  for (const field of fields) {
    const before = field === "bankAccount" ? invoiceBankAccount(saved) : refreshed[field];
    const after =
      field === "bankAccount" ? overrides!.bankAccount! : (overrides?.[field] ?? supplier[field]);
    if (before === after) continue;
    review.changes.push({ field, before, after });
    refreshed[field] = after;
  }
  if (!review.changes.length) {
    review.excluded = "unchanged";
    return { review };
  }
  const account = fields.includes("bankAccount");
  const proposed = invoiceInput.safeParse({
    ...editable.parse(saved),
    supplier: {
      ...saved.supplier,
      sourceVersion: account ? saved.supplier.sourceVersion : supplier.version,
      fields: refreshed,
    },
    bankAccountOverride: account ? null : saved.bankAccountOverride,
  });
  if (!proposed.success || invoiceIssues(proposed.data).length) {
    review.excluded = "invalid";
    return { review };
  }
  if (account) {
    // Bind this one reviewed change to the payment history too. Reversing and
    // replacing a payment restores the same balance but invalidates the preview.
    review.accountApproval = createHash("sha256")
      .update(
        JSON.stringify([
          row.organizationId,
          input.from,
          input.to,
          input.number,
          input.tag,
          supplier.version,
          balance!.paymentVersion,
          review,
        ])
      )
      .digest("hex");
  }
  return { review, values: proposed.data };
}

async function reviewRows(
  tx: Transaction,
  supplier: Parameters<typeof candidate>[1],
  input: Selection,
  rows: Row[]
) {
  const balances = new Map<string, Balance>();
  if (input.fields.includes("bankAccount") && rows.length) {
    const { source, fields } = paymentTotals(tx, input.organizationId);
    const payments = await tx
      .select({ id: invoice.id, ...fields })
      .from(invoice)
      .leftJoin(source, eq(source.invoiceId, invoice.id))
      .where(
        and(
          eq(invoice.organizationId, input.organizationId),
          inArray(
            invoice.id,
            rows.map((row) => row.id)
          )
        )
      );
    for (const payment of payments) balances.set(payment.id, payment);
  }
  return rows.map((row) => candidate(row, supplier, input, balances.get(row.id)));
}

function scope(tx: Transaction, input: Selection) {
  return and(
    eq(invoice.organizationId, input.organizationId),
    isNotNull(invoice.number),
    input.from ? gte(invoice.issueDate, input.from) : undefined,
    input.to ? lte(invoice.issueDate, input.to) : undefined,
    input.number ? eq(invoice.number, input.number) : undefined,
    invoiceTagFilter(tx, input.organizationId, input.tag)
  );
}

export const previewBulkCorrections = defineOperation({
  name: "preview_bulk_supplier_corrections",
  description:
    "Preview supplier corrections by issue dates, tag or exact number. Specify fields to copy from the profile or matching overrides. For fully paid bank invoices only, set fields to [bankAccount] with overrides.bankAccount to restore the historical account and clear any invoice override. Use from: null for no start date, offset: 0 then pages of 50. Skip rows with a non-null excluded reason.",
  permission: "supplier:read",
  additionalPermissions: ["invoice:read"],
  kind: "read",
  input: bulkSelection.safeExtend({ offset: z.int().min(0).max(2147483647) }),
  output: bulkPreview,
  async run(context, input) {
    const { tx } = context;
    const supplier = await readBillingProfile.run(context, input);
    const where = scope(tx, input);
    const payer = sql`${invoice.supplier}->'fields'->>'vatStatus' = 'payer'`;
    const [counts] = await tx
      .select({
        invoices: sql`count(*) filter (where ${invoice.creditOfId} is null)`.mapWith(Number),
        credits:
          sql`count(*) filter (where ${invoice.creditOfId} is not null and ${payer})`.mapWith(
            Number
          ),
        cancellations:
          sql`count(*) filter (where ${invoice.creditOfId} is not null and not (${payer}))`.mapWith(
            Number
          ),
      })
      .from(invoice)
      .where(where);
    const rows = await tx
      .select()
      .from(invoice)
      .where(where)
      .orderBy(invoice.issueDate, invoice.number, invoice.id)
      .offset(input.offset)
      .limit(bulkPageSize);
    return {
      ...counts,
      supplierVersion: supplier.version,
      items: (await reviewRows(tx, supplier, input, rows)).map(({ review }) => review),
    };
  },
});

export const applyBulkCorrections = defineOperation({
  name: "apply_bulk_supplier_corrections",
  description:
    "Apply a reviewed preview_bulk_supplier_corrections selection atomically. Repeat filters, fields, overrides and supplierVersion. Pass id, version and lockVersion per selected row (up to 50). For bankAccount also pass each row's accountApproval from preview. Does not change the billing profile.",
  permission: "invoice:corrections:write",
  additionalPermissions: ["invoice:read", "supplier:read"],
  kind: "write",
  input: bulkApproval,
  output: z.strictObject({ updated: z.int().positive() }),
  async run(context, input) {
    const { tx } = context;
    const supplier = await readBillingProfile.run(context, input);
    if (supplier.version !== input.supplierVersion) throw new OperationError("conflict");
    const approved = new Map(input.selected.map((row) => [row.id, row]));
    const rows = await tx
      .select()
      .from(invoice)
      .where(and(scope(tx, input), inArray(invoice.id, [...approved.keys()])));
    if (rows.length !== approved.size) throw new OperationError("conflict");

    // Rebuild every proposed change from saved data under the profile write lock.
    // A changed revision, credit or intervening lock invalidates the entire batch.
    const proposals = await reviewRows(tx, supplier, input, rows);
    const writes = proposals.map(({ review, values }) => {
      const expected = approved.get(review.id)!;
      if (
        expected.version !== review.version ||
        expected.lockVersion !== review.lockVersion ||
        expected.accountApproval !== review.accountApproval ||
        !values
      )
        throw new OperationError("conflict");
      return {
        id: review.id,
        organizationId: input.organizationId,
        version: review.version,
        requestId: randomUUID(),
        invoice: values,
      };
    });
    for (const write of writes)
      await correctSupplierSnapshot(
        context,
        write,
        input.fields.includes("bankAccount") ? "paidAccount" : "billing"
      );
    context.auditRecordIds = writes.map(({ id }) => id);
    return { updated: writes.length };
  },
});
