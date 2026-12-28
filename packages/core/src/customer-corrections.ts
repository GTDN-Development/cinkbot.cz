import { randomUUID } from "node:crypto";
import { and, count, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { z } from "zod";
import { invoice } from "@cinkbot/db";
import { bulkPageSize } from "./accounting.ts";
import {
  customerCorrectionApproval,
  customerCorrectionPreview,
  customerCorrectionSelection,
  type CustomerCorrectionPreview,
} from "./customer-correction-inputs.ts";
import { invoiceInput, invoiceIssues, type InvoiceSources } from "./invoice.ts";
import { correctInvoice, readInvoiceSources, toRecord } from "./invoice-operations.ts";
import { defineOperation, OperationError } from "./operations.ts";

type Selection = z.output<typeof customerCorrectionSelection>;
type Context = Parameters<typeof readInvoiceSources.run>[0];
const editable = z.object(invoiceInput.shape);

async function currentCustomer(context: Context, { organizationId, customerId }: Selection) {
  const { customer } = await readInvoiceSources.run(context, {
    organizationId,
    customerId,
    catalogIds: [],
  });
  if (!customer) throw new OperationError("not_found");
  return customer;
}

function scope(input: Selection) {
  return and(
    eq(invoice.organizationId, input.organizationId),
    eq(invoice.customerId, input.customerId),
    isNotNull(invoice.number),
    input.from ? gte(invoice.issueDate, input.from) : undefined,
    input.to ? lte(invoice.issueDate, input.to) : undefined
  );
}

function candidate(
  row: typeof invoice.$inferSelect,
  current: NonNullable<InvoiceSources["customer"]>,
  { fields }: Selection
) {
  const saved = toRecord(row);
  const review: CustomerCorrectionPreview["items"][number] = {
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
  if (
    !saved.customer ||
    saved.customer.sourceId !== current.sourceId ||
    saved.customer.sourceVersion > current.sourceVersion
  ) {
    review.excluded = "invalid";
    return { review };
  }

  const refreshed = { ...saved.customer.fields };
  for (const field of fields) {
    const before = refreshed[field];
    const after = current.fields[field];
    if (before === after) continue;
    review.changes.push({ field, before, after });
    refreshed[field] = after;
  }
  if (!review.changes.length) {
    review.excluded = "unchanged";
    return { review };
  }
  const proposed = invoiceInput.safeParse({
    ...editable.parse(saved),
    customer: { ...current, fields: refreshed },
  });
  if (!proposed.success || invoiceIssues(proposed.data).length) {
    review.excluded = "invalid";
    return { review };
  }
  return { review, values: proposed.data };
}

export const previewCustomerCorrections = defineOperation({
  name: "preview_customer_corrections",
  description:
    "Compare selected billing fields of an active contact with issued invoices linked to that exact contact. Filter by inclusive issue dates. Review up to 50 at a time, including exclusions and fields that would be cleared.",
  permission: "invoice:read",
  additionalPermissions: ["directory:read"],
  kind: "read",
  input: customerCorrectionSelection.safeExtend({
    offset: z.int().min(0).max(2147483647).default(0),
  }),
  output: customerCorrectionPreview,
  async run(context, input) {
    const { tx } = context;
    const customer = await currentCustomer(context, input);
    const where = scope(input);
    const [{ total }] = await tx.select({ total: count() }).from(invoice).where(where);
    const rows = await tx
      .select()
      .from(invoice)
      .where(where)
      .orderBy(invoice.issueDate, invoice.number, invoice.id)
      .offset(input.offset)
      .limit(bulkPageSize);
    return {
      customerVersion: customer.sourceVersion,
      total,
      items: rows.map((row) => candidate(row, customer, input).review),
    };
  },
});

export const applyCustomerCorrections = defineOperation({
  name: "apply_customer_corrections",
  description:
    "Apply approved customer changes from preview_customer_corrections. Repeat the same customer, dates and fields, supply customerVersion and up to 50 selected id/version/lockVersion triples with no exclusions. Saves all revisions together, preserving numbers, variable symbols and previous versions. Does not email anyone.",
  permission: "invoice:corrections:write",
  additionalPermissions: ["invoice:read", "directory:read"],
  kind: "write",
  input: customerCorrectionApproval,
  output: z.strictObject({ updated: z.int().positive() }),
  async run(context, input) {
    const customer = await currentCustomer(context, input);
    if (customer.sourceVersion !== input.customerVersion) throw new OperationError("conflict");
    const approved = new Map(input.selected.map((row) => [row.id, row]));
    const rows = await context.tx
      .select()
      .from(invoice)
      .where(and(scope(input), inArray(invoice.id, [...approved.keys()])));
    if (rows.length !== approved.size) throw new OperationError("conflict");

    // Rebuild every change under the organization lock. Never accept caller-supplied values.
    const writes = rows.map((row) => {
      const expected = approved.get(row.id)!;
      if (row.version !== expected.version || row.lockVersion !== expected.lockVersion)
        throw new OperationError("conflict");
      const { values } = candidate(row, customer, input);
      if (!values) throw new OperationError("conflict");
      return {
        organizationId: row.organizationId,
        id: row.id,
        version: row.version,
        requestId: randomUUID(),
        invoice: values,
      };
    });
    for (const write of writes) await correctInvoice.run(context, write);
    context.auditRecordIds = writes.map(({ id }) => id);
    return { updated: writes.length };
  },
});
