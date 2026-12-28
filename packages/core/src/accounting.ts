import { z } from "zod";
import { invoiceListInput } from "./invoice.ts";
import { czechIban } from "./payment-qr.ts";
import { supplierBilling, supplierSettings } from "./supplier.ts";
export { flatTaxAdvances, flatTaxInformation } from "./flat-tax.ts";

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

// Only billing details can be copied from the profile. A historical account
// is a separate, explicit change and must pass the domestic account checksum.
const supplier = supplierSettings.shape;
export const billingDetails = supplierBilling.extend({
  ico: supplier.ico.min(1),
  street: supplier.street.min(1),
  postalCode: supplier.postalCode.min(1),
  city: supplier.city.min(1),
});
export const billingField = billingDetails.keyof();
export type BillingField = z.output<typeof billingField>;
export const historicalAccount = supplier.bankAccount
  .min(1)
  .refine((account) => czechIban(account) !== null, "Invalid domestic account number.")
  .describe("Original Czech bank account with bank code, for example 19-2000145399/0800.");
const corrections = billingDetails.extend({ bankAccount: historicalAccount });
const correctionField = corrections.keyof();

export const bulkPageSize = 50;
const date = z.iso.date().regex(/^[1-9]/);
export const bulkSelection = z
  .strictObject({
    organizationId: supplier.organizationId,
    from: date.nullable(),
    to: date.optional(),
    number: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\0\r\n]*$/)
      .optional(),
    tag: invoiceListInput.shape.tag,
    fields: z
      .array(correctionField)
      .min(1)
      .max(billingField.options.length)
      .refine((fields) => new Set(fields).size === fields.length)
      .describe(
        "For a paid invoice's historical account, use only bankAccount and set overrides.bankAccount."
      ),
    // An absent override takes the selected fields from the saved profile.
    // Manual changes must supply exactly the reviewed fields, including any explicit clears.
    overrides: corrections.partial().optional(),
  })
  .refine(({ from, to }) => !from || !to || from <= to, { path: ["to"] })
  .refine(
    ({ fields, overrides }) =>
      !fields.includes("bankAccount") || (fields.length === 1 && !!overrides?.bankAccount),
    { path: ["fields"], message: "Correct bankAccount separately with an explicit override." }
  )
  .refine(
    ({ fields, overrides }) =>
      !overrides ||
      (Object.keys(overrides).length === fields.length &&
        fields.every((field) => overrides[field] !== undefined)),
    { path: ["overrides"] }
  );
const reviewed = z.strictObject({
  // Match PostgreSQL's UUID representation for both duplicate checks and lookups.
  id: z.uuid().toLowerCase(),
  version: z.int().positive(),
  lockVersion: z.int().nonnegative(),
});
function reviewedRows<T extends z.ZodType<{ id: string }>>(item: T) {
  return z
    .array(item)
    .min(1)
    .max(bulkPageSize)
    .refine((rows) => new Set(rows.map(({ id }) => id)).size === rows.length);
}
export const selectedCorrections = reviewedRows(reviewed);
const excluded = ["credit", "cancellation", "credited", "locked", "unchanged", "invalid"] as const;
export const correctionPreviewRow = reviewed.extend({
  number: z.string(),
  issueDate: z.iso.date(),
  customer: z.string(),
  excluded: z.enum(excluded).nullable(),
  changes: z.array(z.strictObject({ field: billingField, before: z.string(), after: z.string() })),
});
const accountApproval = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .optional()
  .describe("For bankAccount only, copy this exact row's approval from the latest preview.");
export const bulkApproval = bulkSelection
  .safeExtend({
    supplierVersion: z.int().nonnegative(),
    selected: reviewedRows(reviewed.extend({ accountApproval })),
  })
  .refine(
    ({ fields, selected }) =>
      selected.every((row) => !!row.accountApproval === fields.includes("bankAccount")),
    {
      path: ["selected"],
      message: "Account corrections require the preview approval for each invoice.",
    }
  );
export const bulkPreview = z.strictObject({
  supplierVersion: z.int().nonnegative(),
  invoices: z.int().nonnegative(),
  credits: z.int().nonnegative(),
  cancellations: z.int().nonnegative(),
  items: z.array(
    correctionPreviewRow.extend({
      accountApproval,
      excluded: z.enum([...excluded, "not_bank", "not_paid"]).nullable(),
      changes: z.array(
        correctionPreviewRow.shape.changes.element.extend({ field: correctionField })
      ),
    })
  ),
});
export type BulkPreview = z.output<typeof bulkPreview>;
