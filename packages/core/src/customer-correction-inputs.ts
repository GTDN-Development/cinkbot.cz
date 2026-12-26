import { z } from "zod";
import { bulkApproval, bulkPreview, bulkSelection } from "./accounting.ts";
import { draftSnapshot } from "./draft-snapshots.ts";

// Keep contact notes and other directory-only fields outside the public contract.
const buyer = draftSnapshot.options[1].shape;
export const customerCorrectionField = buyer.fields.keyof();
export type CustomerCorrectionField = z.output<typeof customerCorrectionField>;

const issued = bulkSelection.shape.to.describe("Inclusive issue date, YYYY-MM-DD.");
export const customerCorrectionSelection = z
  .strictObject({
    organizationId: buyer.organizationId,
    customerId: buyer.sourceId.describe("ID of the active saved customer on the issued invoices."),
    from: issued,
    to: issued,
    fields: z
      .array(customerCorrectionField)
      .min(1)
      .max(customerCorrectionField.options.length)
      .refine((fields) => new Set(fields).size === fields.length)
      .describe("Only these fields will be copied, including any empty values."),
  })
  .refine(({ from, to }) => !from || !to || from <= to, { path: ["to"] });

export const customerCorrectionApproval = customerCorrectionSelection.safeExtend({
  customerVersion: buyer.sourceVersion,
  selected: bulkApproval.shape.selected,
});
const row = bulkPreview.shape.items.element;
export const customerCorrectionPreview = z.strictObject({
  customerVersion: buyer.sourceVersion,
  total: z.int().nonnegative(),
  items: z.array(
    row.extend({
      changes: z.array(row.shape.changes.element.extend({ field: customerCorrectionField })),
    })
  ),
});
export type CustomerCorrectionPreview = z.output<typeof customerCorrectionPreview>;
