import { randomUUID } from "node:crypto";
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
import { invoiceInput, invoiceIssues } from "./invoice.ts";
import { correctSupplierSnapshot, toRecord } from "./invoice-operations.ts";
import { invoiceTagFilter } from "./invoice-tag-operations.ts";
import { defineOperation, OperationError, type Transaction } from "./operations.ts";
import { readBillingProfile } from "./supplier-operations.ts";
import type { SupplierSettings } from "./supplier.ts";

type Row = typeof invoice.$inferSelect;
const editable = z.object(invoiceInput.shape);
function candidate(
  row: Row,
  supplier: Pick<SupplierSettings, BillingField | "version">,
  { fields, overrides }: z.output<typeof bulkSelection>
) {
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
  if (review.excluded) return { review };

  const refreshed = { ...saved.supplier.fields };
  for (const field of fields) {
    const before = refreshed[field];
    const after = overrides?.[field] ?? supplier[field];
    if (before === after) continue;
    review.changes.push({ field, before, after });
    refreshed[field] = after;
  }
  if (!review.changes.length) {
    review.excluded = "unchanged";
    return { review };
  }
  const input = invoiceInput.safeParse({
    ...editable.parse(saved),
    supplier: { ...saved.supplier, sourceVersion: supplier.version, fields: refreshed },
  });
  if (!input.success || invoiceIssues(input.data).length) {
    review.excluded = "invalid";
    return { review };
  }
  return { review, values: input.data };
}

function scope(tx: Transaction, input: z.output<typeof bulkSelection>) {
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
    "Preview changes to issued invoices by issue dates, tag or exact number. Specify fields to copy from the profile or matching overrides. Use from: null for no start date, offset: 0 then pages of 50. Skip rows with a non-null excluded reason.",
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
      items: rows.map((row) => candidate(row, supplier, input).review),
    };
  },
});

export const applyBulkCorrections = defineOperation({
  name: "apply_bulk_supplier_corrections",
  description:
    "Apply a reviewed preview_bulk_supplier_corrections selection atomically. Repeat filters, fields, overrides and supplierVersion. Pass only id, version and lockVersion per selected row (up to 50). Does not change the billing profile.",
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
    const writes = rows.map((row) => {
      const expected = approved.get(row.id)!;
      if (expected.version !== row.version || expected.lockVersion !== row.lockVersion)
        throw new OperationError("conflict");
      const { values } = candidate(row, supplier, input);
      if (!values) throw new OperationError("conflict");
      return {
        id: row.id,
        organizationId: row.organizationId,
        version: row.version,
        requestId: randomUUID(),
        invoice: values,
      };
    });
    for (const write of writes) await correctSupplierSnapshot(context, write);
    return { updated: writes.length };
  },
});
