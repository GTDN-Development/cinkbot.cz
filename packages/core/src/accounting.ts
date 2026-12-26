import { z } from "zod";
import { supplierSettings } from "./supplier.ts";

export const exportFormat = z.enum(["bundle", "pdf", "isdoc", "excel", "csv"]);
export type ExportFormat = z.infer<typeof exportFormat>;

export const exportLimits = {
  bundle: 100,
  pdf: 100,
  isdoc: 1000,
  excel: 5000,
  csv: 5000,
} satisfies Record<ExportFormat, number>;

export const accountingPreferences = z
  .strictObject({
    organizationId: supplierSettings.shape.organizationId,
    version: z.int().nonnegative(),
    method: z.enum(["flat-tax", "flat-expenses", "records", "books"]).nullable(),
    band: z.int().min(1).max(3).nullable(),
    format: exportFormat,
  })
  .refine(({ method, band }) => method === "flat-tax" || band === null);
export type AccountingPreferences = z.output<typeof accountingPreferences>;

// Only billing details can be refreshed in bulk. Changing a VAT regime or
// payment destination requires reviewing the whole invoice in the editor.
export const billingField = z.enum([
  "name",
  "subtitle",
  "ico",
  "dic",
  "street",
  "postalCode",
  "city",
  "registry",
  "email",
  "phone",
]);
export type BillingField = z.output<typeof billingField>;

export const bulkPageSize = 50;
export const bulkSelection = z.strictObject({
  organizationId: supplierSettings.shape.organizationId,
  from: z.iso.date().regex(/^[1-9]/),
  fields: z
    .array(billingField)
    .min(1)
    .max(billingField.options.length)
    .refine((fields) => new Set(fields).size === fields.length),
});
const reviewed = z.strictObject({
  // Match PostgreSQL's UUID representation for both duplicate checks and lookups.
  id: z.uuid().toLowerCase(),
  version: z.int().positive(),
  lockVersion: z.int().nonnegative(),
});
export const bulkApproval = bulkSelection.extend({
  supplierVersion: z.int().nonnegative(),
  selected: z
    .array(reviewed)
    .min(1)
    .max(bulkPageSize)
    .refine((rows) => new Set(rows.map(({ id }) => id)).size === rows.length),
});
export const bulkPreview = z.strictObject({
  supplierVersion: z.int().nonnegative(),
  invoices: z.int().nonnegative(),
  credits: z.int().nonnegative(),
  cancellations: z.int().nonnegative(),
  items: z.array(
    reviewed.extend({
      number: z.string(),
      issueDate: z.iso.date(),
      customer: z.string(),
      excluded: z
        .enum(["credit", "cancellation", "credited", "locked", "unchanged", "invalid"])
        .nullable(),
      changes: z.array(
        z.strictObject({ field: billingField, before: z.string(), after: z.string() })
      ),
    })
  ),
});
export type BulkPreview = z.output<typeof bulkPreview>;
