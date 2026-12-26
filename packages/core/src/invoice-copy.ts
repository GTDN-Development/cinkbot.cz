import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { invoice } from "@cinkbot/db";
import { hasNegativeLines, invoiceRecord } from "./invoice.ts";
import {
  prepareInvoiceEditor,
  readInvoice,
  readInvoiceSources,
  toRecord,
} from "./invoice-operations.ts";
import { defineOperation, OperationError } from "./operations.ts";

const warning = z.enum(["customer_unavailable", "vat_changed", "negative_lines"]);

export const prepareInvoiceCopy = defineOperation({
  name: "prepare_invoice_copy",
  description:
    "Prepare an unsaved copy of the latest invoice or draft with current supplier, dates and active customer. Review VAT changes, select a missing customer and resolve negative lines before saving draft with a NEW UUID and version 0. Credit notes cannot be copied.",
  permission: "invoice:write",
  additionalPermissions: ["invoice:read", "directory:read"],
  kind: "read",
  input: readInvoice.input.omit({ version: true }),
  output: prepareInvoiceEditor.output.extend({
    sourceVersion: invoiceRecord.shape.version,
    warnings: z.array(warning),
  }),
  async run(context, { organizationId, id }) {
    // Only the latest snapshot is needed, not the payments or revision history.
    const [row] = await context.tx
      .select()
      .from(invoice)
      .where(and(eq(invoice.organizationId, organizationId), eq(invoice.id, id)));
    if (!row) throw new OperationError("not_found");
    if (row.credit) throw new OperationError("invalid_input", [{ field: "id", code: "custom" }]);
    const source = toRecord(row);
    const { defaultUnit, draft } = await prepareInvoiceEditor.run(context, { organizationId });
    const warnings: z.output<typeof warning>[] = [];
    if (source.customer) {
      const { customer } = await readInvoiceSources.run(context, {
        organizationId,
        customerId: source.customer.sourceId,
        catalogIds: [],
      });
      draft.customer = customer;
      if (!customer) warnings.push("customer_unavailable");
    }

    // Keep agreed prices even if their catalog entries have changed. In particular,
    // never silently discard a historical discount or convert it into a charge.
    const payer = draft.supplier.fields.vatStatus === "payer";
    if (payer !== (source.supplier.fields.vatStatus === "payer")) warnings.push("vat_changed");
    if (hasNegativeLines(source)) warnings.push("negative_lines");
    draft.items = source.items.map((item) => ({
      ...item,
      id: randomUUID(),
      sourceId: null,
      sourceVersion: null,
      vatRate: payer ? item.vatRate : 0,
    }));
    draft.note = source.note;
    draft.intro = source.intro;
    draft.paymentMethod = source.paymentMethod;
    return { draft, defaultUnit, sourceVersion: source.version, warnings };
  },
});
