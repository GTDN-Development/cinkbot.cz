import { z } from "zod";
import { importedDic, externalDic } from "./directory.ts";
import {
  draftSnapshot,
  importIdentity,
  invoiceInput,
  invoiceTagsInput,
  invoiceWrite,
  originalInvoiceNumber,
  originalVariableSymbol,
} from "./invoice.ts";

const [supplier, customer] = draftSnapshot.options;
const historicalCustomer = customer.extend({
  fields: customer.shape.fields.extend({ dic: importedDic }),
});

export const invoiceImport = invoiceWrite
  .extend({
    version: z.literal(0).default(0),
    ...importIdentity.shape,
    numbering: z
      .enum(["original", "automatic"])
      .default("original")
      .describe(
        "Original requires number. Automatic allocates a new number from the profile, omit number."
      ),
    number: originalInvoiceNumber.optional(),
    variableSymbol: originalVariableSymbol
      .optional()
      .describe(
        "String preserves leading zeros. Null means none. Omit for the numbering mode default (original: none, automatic: profile)."
      ),
    tags: invoiceTagsInput.optional(),
    expectedGrossHalere: z
      .int()
      .nonnegative()
      .optional()
      .describe("Reject if the computed total differs from the original in haléře."),
    invoice: invoiceInput.safeExtend({
      supplier: supplier.describe(
        "Keep the profile link from prepare_invoice. Set fields to the historical supplier. Register any past bank account in the profile first."
      ),
      customer: historicalCustomer.describe(
        "Keep the customer link from read_invoice_sources. Set fields to the historical customer. Archived contacts can keep their existing ID and version."
      ),
    }),
  })
  .refine((value) => (value.numbering === "original") === (value.number !== undefined), {
    path: ["number"],
  });

export const billingCorrection = invoiceWrite
  .omit({ invoice: true })
  .extend({
    version: z.int().positive(),
    supplier: z
      .strictObject(supplier.shape.fields.shape)
      .omit({ bankAccount: true, vatStatus: true })
      .partial()
      .optional(),
    customer: z
      .strictObject({ ...customer.shape.fields.shape, dic: externalDic })
      .partial()
      .optional(),
  })
  .refine(
    (value) =>
      Object.keys(value.supplier ?? {}).length + Object.keys(value.customer ?? {}).length > 0
  );
