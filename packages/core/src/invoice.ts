import { invoiceTextIssue, isXmlText } from "./invoice-text.ts";
import { czechIban } from "./payment-qr.ts";
import { z } from "zod";
import { invoiceTagKey, invoiceTagMaxLength, invoiceTagPattern } from "./invoice-tag-names.ts";
import { palette, paletteKeys, type PaletteKey } from "./profile-colors.ts";
import { invoiceSettlement } from "./invoice-payment.ts";
import { draftSnapshot } from "./draft-snapshots.ts";
import { calculateDraftTotals, maxUnitPriceHalere } from "./draft-totals.ts";
import { catalogRecord } from "./directory.ts";
import { reportWindowError, reportWindowFields, validReportWindow } from "./report-period.ts";
import { invoiceAppearance, missingSupplierFields, supplierSettings } from "./supplier.ts";

export { invoiceTagKey } from "./invoice-tag-names.ts";
export * from "./draft-snapshots.ts";
export * from "./draft-totals.ts";
export { invoiceChanges } from "./invoice-changes.ts";
export * from "./payment-qr.ts";
export { isXmlText, invoiceTextIssue } from "./invoice-text.ts";
export * from "./invoice-payment.ts";
export * from "./invoice-credit.ts";

const organizationId = supplierSettings.shape.organizationId;
const version = supplierSettings.shape.version;
const date = z.union([z.iso.date().regex(/^[1-9]/), z.literal("")]);
const text = (limit: number) =>
  z
    .string()
    .trim()
    .max(limit)
    .regex(/^[^\0]*$/);
const line = (limit: number) => text(limit).regex(/^[^\r\n]*$/);

export const invoiceLine = z.strictObject({
  id: z.uuid().describe("Stable line UUID. Generate a new UUID for each added line."),
  sourceId: catalogRecord.shape.id
    .toLowerCase()
    .nullable()
    .describe("Catalog item ID, or null for a manual line."),
  sourceVersion: catalogRecord.shape.version
    .nullable()
    .describe("Catalog version copied, or null for a manual line."),
  name: line(200),
  description: text(1000),
  quantity: z
    .string()
    .trim()
    .regex(/^\d{1,16}(?:[.,]\d{1,3})?$/)
    .describe("Positive decimal quantity with up to three fractional digits."),
  unit: line(40),
  priceHalere: z
    .int()
    .min(-maxUnitPriceHalere)
    .max(maxUnitPriceHalere)
    .describe(
      "Unit price excluding VAT in whole haléře (100 = 1 CZK). Historical imports and their corrections may include negative discounts and rounding lines. Keep quantity positive."
    ),
  vatRate: z
    .int()
    .min(0)
    .max(100)
    .describe("Whole percentage. Use zero unless the supplier is a VAT payer."),
});

export type InvoiceLine = z.output<typeof invoiceLine>;

export function hasNegativeLines(invoice: Pick<InvoiceInput, "items">) {
  return invoice.items.some((item) => item.priceHalere < 0);
}

const [supplier, customer, catalog] = draftSnapshot.options;
export const invoiceSourcesInput = z.strictObject({
  organizationId,
  customerId: z.uuid().nullable(),
  catalogIds: z.array(z.uuid()).max(100),
});
export const invoiceSources = z.strictObject({
  customer: customer.nullable(),
  catalog: z.array(catalog),
});
export type InvoiceSources = z.output<typeof invoiceSources>;

export const invoiceBankAccounts = z.strictObject({
  bankAccount: supplierSettings.shape.bankAccount,
  additionalBankAccounts: supplierSettings.shape.additionalBankAccounts,
});
export type InvoiceBankAccounts = z.output<typeof invoiceBankAccounts>;

const fields = {
  organizationId,
  supplier: supplier.describe("Copy from prepare_invoice or keep the saved supplier snapshot."),
  customer: customer
    .nullable()
    .describe(
      "Copy billing fields, ID and version from get_customer. Preserve the saved snapshot until explicitly refreshed. Required to issue."
    ),
  issueDate: date,
  dueDate: date,
  taxDate: date,
  paymentMethod: z.enum(["bank", "cash"]),
  appearance: invoiceAppearance
    .optional()
    .describe(
      "Versioned PDF template and display options. Omit to keep the draft's selection or inherit the profile defaults for a new invoice."
    ),
  bankAccountOverride: supplierSettings.shape.bankAccount
    .min(1)
    .nullable()
    .default(null)
    .describe(
      "Choose a saved account from list_invoice_bank_accounts. Null uses the bank account in the supplier snapshot."
    ),
  items: z
    .array(invoiceLine)
    .max(100)
    .describe("Lines in display order. Keep each line ID when reordering."),
  intro: text(1000)
    .optional()
    .describe("Text printed above the items. Pass an empty string to remove it."),
  note: text(2000),
  orderNumber: line(100),
};

// Preserve omission on writes until the saved draft can supply its selected account.
const draftFields = {
  ...fields,
  bankAccountOverride: fields.bankAccountOverride
    .removeDefault()
    .optional()
    .describe(
      "Omit to keep the draft's selected account. Null uses the bank account in the supplier snapshot. Select another saved account from list_invoice_bank_accounts."
    ),
};
const draftInput = z.strictObject(draftFields).superRefine((input, ctx) => {
  const ids = new Set<string>();
  for (const [index, item] of input.items.entries()) {
    if (ids.has(item.id) || (item.sourceId === null) !== (item.sourceVersion === null)) {
      ctx.addIssue({ code: "custom", path: ["items", index], message: "Invalid line reference." });
    }
    ids.add(item.id);
    if (item.vatRate !== 0 && input.supplier.fields.vatStatus !== "payer") {
      ctx.addIssue({
        code: "custom",
        path: ["items", index, "vatRate"],
        message: "Unexpected VAT.",
      });
    }
  }
  try {
    const totals = calculateDraftTotals(input.items);
    if (hasNegativeLines(input) && (totals.netHalere <= 0 || totals.vatHalere < 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["items"],
        message: "Discounted invoices require a positive net amount and nonnegative VAT.",
      });
    }
  } catch {
    ctx.addIssue({ code: "custom", path: ["items"], message: "Invalid quantity or amount." });
  }
});
export const invoiceInput = draftInput.safeExtend({
  bankAccountOverride: fields.bankAccountOverride,
});
export type InvoiceInput = z.input<typeof invoiceInput>;

export const invoiceWrite = z.strictObject({
  organizationId,
  invoice: draftInput.safeExtend({
    items: z
      .array(
        invoiceLine.extend({
          priceHalere: catalogRecord.shape.priceHalere.describe(
            "Nonnegative unit price excluding VAT in whole haléře (100 = 1 CZK)."
          ),
        })
      )
      .max(100)
      .describe("Lines in display order. Keep each line ID when reordering."),
  }),
  id: z.uuid().describe("Generate once for a new invoice. Use the same ID for subsequent changes."),
  version: version.describe(
    "Zero for a new invoice, otherwise the version returned by the last read or save."
  ),
  requestId: z
    .uuid()
    .describe("New UUID for each action. Reuse only to retry the identical request."),
});
export type InvoiceWrite = z.input<typeof invoiceWrite>;
export const invoicePreviewInput = invoiceWrite.omit({ requestId: true });
export type InvoicePreviewInput = z.input<typeof invoicePreviewInput>;
// Omitting an override must never reset the payment destination on an issued invoice.
export const invoiceCorrection = invoiceWrite.extend({
  id: z.uuid().describe("ID of the issued invoice."),
  version: version.positive().describe("Current version of the issued invoice."),
  paymentVersion: invoiceSettlement.shape.paymentVersion
    .optional()
    .describe(
      "Copy settlement.paymentVersion from read_invoice when changing the gross amount. Omission assumes no payment activity."
    ),
  invoice: invoiceInput.safeExtend({
    bankAccountOverride: fields.bankAccountOverride
      .removeDefault()
      .describe(
        "Keep the saved override, select another saved account or send null to use the supplier snapshot."
      ),
  }),
});

const dated = z.iso.date().regex(/^[1-9]/);
const creditLine = z.strictObject({
  id: z.uuid(),
  netHalere: z.int().nonnegative(),
  vatHalere: z.int().nonnegative(),
  grossHalere: z.int().nonnegative(),
});
const reason = text(500).min(1);
export const creditNoteInput = z.strictObject({
  organizationId,
  id: z.uuid().describe("ID of the original issued invoice."),
  version: version.positive(),
  paymentVersion: invoiceSettlement.shape.paymentVersion,
  requestId: invoiceWrite.shape.requestId,
  issueDate: dated,
  taxDate: date.describe("Day of correction for VAT payers. Empty string for non-payers."),
  reason: reason.refine(isXmlText, "Remove invalid XML characters."),
  lines: z
    .array(z.strictObject({ id: z.uuid(), netHalere: z.int().positive() }))
    .min(1)
    .max(100)
    .describe(
      "Original item IDs with positive amounts to credit excluding VAT, in haléře. Use read_invoice.creditable for remaining amounts."
    ),
});
export type CreditNoteInput = z.output<typeof creditNoteInput>;

export const originalInvoiceNumber = z
  .string()
  .trim()
  .max(64)
  .regex(/^[a-zA-Z0-9À-ÖØ-öø-ž][a-zA-Z0-9À-ÖØ-öø-ž ._\/-]*$/)

  .describe("Exact original invoice number, e.g. 20210021 or FB20250001.");
export const originalVariableSymbol = z
  .string()
  .regex(/^[0-9]{1,10}$/)
  .nullable();

export const renumberLimit = 50;
export const renumberSelection = z.strictObject({
  organizationId,
  changes: z
    .array(
      z
        .strictObject({
          id: z.uuid().toLowerCase().describe("Cinkbot invoice ID, not an external source ID."),
          number: originalInvoiceNumber
            .optional()
            .describe("Target invoice number. Omit to keep the current number."),
          variableSymbol: originalVariableSymbol
            .optional()
            .describe(
              "One to ten digits, including leading zeros. Null clears it. Omit to keep the current symbol."
            ),
        })
        .refine((change) => change.number !== undefined || change.variableSymbol !== undefined)
    )
    .min(1)
    .max(renumberLimit)
    .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length),
});
const renumberApproval = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .describe("Approval returned by preview_invoice_renumbering for this exact batch and order.");
export const renumberConfirmation = renumberSelection.extend({ approval: renumberApproval });
export const renumberPreview = z.strictObject({
  items: z.array(
    z.strictObject({
      id: z.uuid(),
      version: version.positive(),
      lockVersion: version,
      number: z.string(),
      variableSymbol: z.string().nullable(),
      newNumber: z.string(),
      newVariableSymbol: z.string().nullable(),
      issueDate: z.iso.date(),
      customer: z.string(),
      excluded: z.enum(["locked", "credit", "credited", "unchanged", "duplicate"]).nullable(),
      duplicateSymbol: z
        .boolean()
        .describe(
          "Another invoice uses or previously used the target symbol. Review payment matching before applying."
        ),
    })
  ),
  approval: renumberApproval.nullable(),
});
export type RenumberPreview = z.output<typeof renumberPreview>;

export const importIdentity = z.strictObject({
  source: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_.-]{0,63}$/)
    .describe(
      "Stable ID of the source system, e.g. legacy-crm. Use a distinct ID for each source account."
    ),
  externalId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[^\x00-\x1f\x7f]+$/)
    .describe("Original record ID as a string. Unique per source and profile."),
});

export const invoiceRecord = z.strictObject({
  ...fields,
  id: z.uuid(),
  version: version.positive(),
  status: z.enum(["draft", "issued"]),
  number: z.string().nullable(),
  variableSymbol: z.string().nullable(),
  importedFrom: importIdentity
    .extend({
      numbering: z.enum(["original", "automatic"]),
    })
    .optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  issuedAt: z.iso.datetime().nullable(),
  totals: z.strictObject({ netHalere: z.int(), vatHalere: z.int(), grossHalere: z.int() }),
  credit: z
    .strictObject({
      originalId: z.uuid(),
      originalNumber: z.string(),
      originalVersion: version.positive(),
      reason,
      lines: z.array(creditLine),
    })
    .optional()
    .describe(
      "Present only on credit notes. Line amounts are positive magnitudes. Document totals are negative."
    ),
});
export type Invoice = z.output<typeof invoiceRecord>;

export const invoiceTagName = z
  .string()
  .trim()
  .normalize()
  .min(1)
  .max(invoiceTagMaxLength)
  .regex(invoiceTagPattern);
const tagFields = z.strictObject({
  name: invoiceTagName,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  paletteKey: z
    .enum(paletteKeys)
    .optional()
    .describe(
      "Adaptive color preset. Omit for a fixed custom HEX, even if it matches a preset. With a preset, color is its light-mode HEX."
    ),
});
function matchesPreset({ color, paletteKey }: { color?: string; paletteKey?: PaletteKey }) {
  return !paletteKey || !color || color.toLowerCase() === palette[paletteKey];
}
export const invoiceTag = tagFields.refine(matchesPreset, { path: ["color"] });
export type InvoiceTag = z.output<typeof invoiceTag>;
export const invoiceTagInput = tagFields
  .partial({ color: true })
  .refine(matchesPreset, { path: ["color"] });
export const invoiceTagLimit = 20;
export const invoiceTagsInput = z
  .array(invoiceTagInput)
  .max(invoiceTagLimit)
  .refine((tags) => new Set(tags.map((tag) => invoiceTagKey(tag.name))).size === tags.length)
  .describe(
    "Profile tags. Names are case-insensitive. Optional HEX or paletteKey applies only to new tags."
  );
const assignedTags = z.array(invoiceTag).max(invoiceTagLimit);

export const invoiceDetail = z.strictObject({
  invoice: invoiceRecord,
  tags: assignedTags.describe("Current profile tags, independent of the requested revision."),
  latestVersion: version.positive(),
  lockVersion: version.describe(
    "Current manual lock counter, independent of the invoice revision."
  ),
  lockedAt: z.iso
    .datetime()
    .nullable()
    .describe("Time of the current manual lock, otherwise null."),
  recurring: z
    .strictObject({ id: z.uuid(), name: z.string(), date: dated, deleted: z.boolean() })
    .optional(),
  settlement: invoiceSettlement.nullable(),
  creditable: z.array(creditLine).optional(),
  credits: z
    .array(
      z.strictObject({
        id: z.uuid(),
        number: z.string(),
        issueDate: dated,
        grossHalere: z.int().negative(),
        reason,
      })
    )
    .optional(),
  events: z.array(
    z.strictObject({
      type: z.enum(["created", "updated", "issued", "corrected", "locked", "unlocked"]),
      lockVersion: version.positive().optional(),
      version: version.positive(),
      changes: z.array(
        z.strictObject({
          field: z.string(),
          before: z.string(),
          after: z.string(),
          itemName: z.string().optional(),
        })
      ),
      at: z.iso.datetime(),
      actor: z.string(),
    })
  ),
});
export type InvoiceDetail = z.output<typeof invoiceDetail>;

export const invoiceSort = z.enum([
  "number",
  "symbol",
  "customer",
  "description",
  "issueDate",
  "dueDate",
  "amount",
  "status",
  "saved",
  "itemCount",
  "tags",
]);
export const invoiceSortDirection = z.enum(["asc", "desc"]);

export const invoicePageLimit = 100;
export const invoiceListInput = z
  .strictObject({
    organizationId,
    ...importIdentity.partial().shape,
    tag: invoiceTagName.optional().describe("Exact tag name, ignoring case."),
    recurringId: z
      .uuid()
      .optional()
      .describe("Only invoices generated by this recurring template."),
    customerId: z.uuid().optional().describe("Exact contact ID, including archived contacts."),
    search: line(200).default(""),
    status: z.enum(["all", "draft", "issued", "unpaid", "paid", "overdue"]).default("all"),
    sort: invoiceSort
      .optional()
      .describe(
        "Set together with direction. Sort across pages, missing values last. Description is the first line name, amount is signed gross, status starts with overdue in ascending order. Default: newest issue date first, then drafts. Use saved/desc for last modification. Search prioritizes exact numbers and recurringId orders by scheduled date."
      ),
    direction: invoiceSortDirection.optional().describe("Required when sort is set."),
    offset: z.int().min(0).max(2147483647).default(0),
    limit: z.int().min(1).max(invoicePageLimit).default(25),
  })
  .superRefine(({ sort, direction }, ctx) => {
    if ((sort === undefined) !== (direction === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: [sort ? "direction" : "sort"],
        message: "Set both sort and direction, or omit both.",
      });
    }
  });
export type InvoiceListInput = z.input<typeof invoiceListInput>;

const billingAmount = z
  .string()
  .regex(/^-?\d+$/)
  .describe("Total in whole haléře as a decimal string.");
const billed = z.strictObject({ count: z.int().nonnegative(), grossHalere: billingAmount });

export const invoiceList = z.strictObject({
  items: z.array(
    invoiceRecord.extend({
      tags: assignedTags,
      lockVersion: version,
      lockedAt: z.iso.datetime().optional(),
      settlement: invoiceSettlement.nullable(),
      reminderCount: z.int().nonnegative(),
      lastReminderAt: z.iso.datetime().nullable(),
      emailProblem: z
        .strictObject({
          kind: z.enum(["invoice", "reminder"]),
          status: z.enum(["bounced", "failed", "unknown"]),
        })
        .optional(),
    })
  ),
  paidCount: z.int().nonnegative(),
  unpaidCount: z.int().nonnegative(),
  total: z.int().nonnegative(),
  issuedCount: z.int().nonnegative(),
  issuedSummary: billed
    .extend({
      paymentCount: z
        .int()
        .nonnegative()
        .describe("Posted incoming payments, excluding reversals and refunds."),
      refundCount: z.int().nonnegative().describe("Posted refunds, excluding reversals."),
      paidHalere: z
        .string()
        .regex(/^\d+$/)
        .describe("Net payments after refunds and reversals on matching originals."),
      unpaidCount: z.int().nonnegative(),
      overdueCount: z.int().nonnegative(),
      overdueHalere: z
        .string()
        .regex(/^\d+$/)
        .describe("Part of outstandingHalere past the due date in Prague."),
      outstandingHalere: z
        .string()
        .regex(/^\d+$/)
        .describe(
          "Sum of positive balances after credits and payments. Overpayments do not offset other invoices."
        ),
    })
    .describe(
      "Issued documents matching every filter including status, across all pages. Excludes drafts. Count includes matching credit notes and cancellations, whose gross amounts are negative. All amounts are exact strings in whole haléře."
    ),
  draftCount: z.int().nonnegative(),
  overdueCount: z.int().nonnegative(),
});
export type InvoiceList = z.output<typeof invoiceList>;

export const invoiceActivityInput = z
  .strictObject({
    organizationId,
    ...reportWindowFields,
    customerId: invoiceListInput.shape.customerId,
    search: invoiceListInput.shape.search,
    tag: invoiceListInput.shape.tag,
    status: invoiceListInput.shape.status.describe(
      "Current invoice status, even for past periods. Drafts never contribute activity."
    ),
  })
  .refine(validReportWindow, reportWindowError);
export type InvoiceActivityInput = z.input<typeof invoiceActivityInput>;
export const invoiceActivityPageSize = 20;
const activityRange = {
  today: dated.describe("Current calendar date in Prague."),
  from: dated.nullable().describe("First day included. Null for all available history."),
  to: dated.describe("Last day included."),
};
export const invoiceActivity = z.strictObject({
  ...activityRange,
  count: billed.shape.count.describe("Issued invoices, credits and cancellations."),
  grossHalere: billingAmount.describe("Signed gross billed by issue date, in whole haléře."),
  paidHalere: billingAmount.describe(
    "Net receipts by payment date, in whole haléře. May be negative."
  ),
  paymentCount: z.int().nonnegative().describe("Unreversed incoming payments only."),
  refundCount: z.int().nonnegative().describe("Unreversed refunds only."),
});
export type InvoiceActivity = z.output<typeof invoiceActivity>;

export const invoiceActivityRowsInput = invoiceActivityInput.safeExtend({
  kind: z
    .enum(["invoiced", "received"])
    .describe(
      "Use invoiced for documents by issue date, received for payments and refunds by payment date."
    ),
  offset: invoiceListInput.shape.offset,
  limit: invoiceListInput.shape.limit.removeDefault().default(invoiceActivityPageSize),
});
const activityRow = z.strictObject({
  id: z
    .uuid()
    .describe("Document ID for read_invoice. Payments and refunds use the original invoice ID."),
  number: z.string(),
  customerName: z.string(),
  date: dated.describe("Activity date for the selected kind."),
  issueDate: dated.describe(
    "Issue date of the linked document, possibly outside the payment period."
  ),
  amountHalere: billingAmount.describe("Signed whole haléře. Credits and refunds are negative."),
});
export const invoiceActivityRows = z.strictObject({
  ...activityRange,
  items: z.array(
    z.discriminatedUnion("type", [
      activityRow.extend({
        type: z.enum(["invoice", "credit"]).describe("Credit includes non-VAT cancellations."),
      }),
      activityRow.extend({
        type: z.enum(["payment", "refund"]),
        paymentId: z.uuid().describe("Entry ID from list_invoice_payments."),
      }),
    ])
  ),
  hasMore: z
    .boolean()
    .describe("If true, repeat the same query with offset increased by items.length."),
});
export type InvoiceActivityRows = z.output<typeof invoiceActivityRows>;
export type InvoiceActivityRow = InvoiceActivityRows["items"][number];

// The app's list and quick actions use only a projection of the invoice.
// Full documents, including all lines and historical snapshots, stay available via list_invoices.
const invoiceRow = invoiceList.shape.items.element
  .pick({
    id: true,
    organizationId: true,
    version: true,
    status: true,
    number: true,
    variableSymbol: true,
    issueDate: true,
    dueDate: true,
    updatedAt: true,
    paymentMethod: true,
    settlement: true,
    tags: true,
    lockedAt: true,
    lockVersion: true,
    reminderCount: true,
    lastReminderAt: true,
    emailProblem: true,
  })
  .extend({
    supplier: z.strictObject({
      fields: z.strictObject({
        name: supplierSettings.shape.name,
        vatStatus: supplierSettings.shape.vatStatus,
      }),
    }),
    customer: z
      .strictObject({
        sourceId: customer.shape.sourceId,
        fields: customer.shape.fields.pick({ name: true, email: true }),
      })
      .nullable(),
    credit: invoiceRecord.shape.credit.unwrap().pick({ originalNumber: true }).optional(),
    totals: invoiceRecord.shape.totals.pick({ grossHalere: true }),
    firstItemName: invoiceLine.shape.name.optional(),
    itemCount: z.int().nonnegative(),
    bankAccount: supplierSettings.shape.bankAccount,
  });
export const invoiceRowList = invoiceList.extend({ items: z.array(invoiceRow) });
export type InvoiceRowList = z.output<typeof invoiceRowList>;
export type InvoiceRow = z.output<typeof invoiceRow>;

// execute() projects the app's rows through this allowlist. Keep quick-action
// details such as bank accounts and email addresses out of the public summary.
const invoiceSummary = invoiceRow
  .pick({
    id: true,
    version: true,
    status: true,
    number: true,
    variableSymbol: true,
    issueDate: true,
    dueDate: true,
    updatedAt: true,
    credit: true,
    totals: true,
    settlement: true,
    tags: true,
    lockedAt: true,
    lockVersion: true,
    firstItemName: true,
    itemCount: true,
  })
  .extend({
    customer: z
      .object({
        sourceId: customer.shape.sourceId,
        fields: z.object({ name: customer.shape.fields.shape.name }),
      })
      .nullable(),
  })
  .strip();
export const invoiceSummaryList = invoiceList.extend({ items: z.array(invoiceSummary) });

const billingYear = z.int().min(1000).max(9999);
const balance = z.strictObject({ count: z.int().nonnegative(), amountHalere: billingAmount });

export const customerBillingInput = z.strictObject({
  organizationId,
  customerId: z.uuid().describe("Exact contact ID, including archived contacts."),
  year: billingYear.optional().describe("Issue year. Defaults to the current year in Prague."),
});
export const customerBilling = z.strictObject({
  year: billingYear,
  years: z.array(billingYear).describe("Issue years and the current year in ascending order."),
  months: z.array(billed.extend({ month: z.int().min(1).max(12) })).length(12),
  issued: billed.describe("Issued invoices for the selected year."),
  outstanding: balance.describe("Remaining balances across all years."),
  overdue: balance.describe("Past-due balances across all years."),
  paymentTiming: z.strictObject({
    count: z.int().nonnegative().describe("Fully paid, positive invoices across all years."),
    averageDays: z
      .int()
      .nullable()
      .describe("Rounded mean days from due date to full payment. Negative means early."),
  }),
});
export type CustomerBilling = z.output<typeof customerBilling>;

const exportDate = dated;
const exportSnapshot = z.string().regex(/^[a-f0-9]{64}$/);

export const invoiceExportInput = z
  .strictObject({
    organizationId,
    from: exportDate.describe("First calendar day of the period, inclusive."),
    to: exportDate.describe("Last calendar day of the period, inclusive."),
    dateBy: z
      .enum(["issue", "tax"])
      .default("issue")
      .describe("Use the issue date or the tax date, falling back to the issue date when absent."),
    search: invoiceListInput.shape.search,
    tag: invoiceListInput.shape.tag,
    status: z.enum(["issued", "unpaid", "paid", "overdue"]).default("issued"),
    selected: z
      .array(z.strictObject({ id: z.uuid().toLowerCase(), version: version.positive() }))
      .min(1)
      .max(100)
      .refine((rows) => new Set(rows.map(({ id }) => id)).size === rows.length)
      .optional()
      .describe(
        "Up to 100 distinct issued documents from list_invoices. Each ID must still match its version, the period and every filter, or the whole request fails with conflict."
      ),
    offset: invoiceListInput.shape.offset,
    limit: z.int().min(1).max(100).default(50),
    snapshot: exportSnapshot
      .optional()
      .describe("Pass the first page's snapshot on later requests to reject a changed selection."),
  })
  .refine(({ from, to }) => from <= to, { path: ["to"], message: "Invalid date range." });

export const invoiceExport = z.strictObject({
  items: z.array(invoiceRecord.extend({ settlement: invoiceSettlement, tags: assignedTags })),
  total: z.int().nonnegative().describe("Issued invoices across all matching pages."),
  grossHalere: z
    .string()
    .regex(/^-?\d+$/)
    .describe("Exact gross total of all matching invoices in integer haléře, before payments."),
  snapshot: exportSnapshot,
});
export type InvoiceExport = z.output<typeof invoiceExport>;

export function invoiceBankAccount(invoice: InvoiceInput): string {
  return invoice.bankAccountOverride ?? invoice.supplier.fields.bankAccount;
}

// A newly issued transfer needs a usable payment destination. Historical
// imports and unchanged accounts on issued records retain their printed value.
export function invalidInvoiceAccount(input: InvoiceInput, issued?: Invoice | null) {
  const account = invoiceBankAccount(input);
  return (
    input.paymentMethod === "bank" &&
    !!account &&
    !(issued?.paymentMethod === "bank" && account === invoiceBankAccount(issued)) &&
    !czechIban(account)
  );
}

export const invoiceBlocker = z.strictObject({
  field: z.string().describe("Path in the request, with zero-based item indexes."),
  code: z.enum(["required", "before_issue_date", "invalid_bank_account", "invalid_xml_character"]),
});
type Blocker = z.output<typeof invoiceBlocker>;

// Drafts may be incomplete. Associate each check with both its request path and
// the editor's message so the two presentations cannot drift apart.
function invoiceProblems(input: InvoiceInput) {
  const result: (Blocker & { message: string })[] = [];
  function required(field: string, message: string) {
    result.push({ field: "invoice." + field, code: "required", message });
  }
  const supplier = input.supplier.fields;
  const textIssue = invoiceTextIssue(input);
  if (textIssue)
    result.push({
      field: "invoice." + textIssue.field,
      code: "invalid_xml_character",
      message: textIssue.message,
    });
  for (const field of missingSupplierFields(supplier)) {
    const message =
      field === "name"
        ? "Doplňte jméno nebo název dodavatele."
        : field === "dic"
          ? "Doplňte DIČ dodavatele."
          : "Doplňte IČO a celou adresu dodavatele.";
    required("supplier.fields." + field, message);
  }
  if (!input.customer) required("customer", "Vyberte odběratele.");
  if (!input.issueDate) required("issueDate", "Vyplňte datum vystavení.");
  if (!input.dueDate) required("dueDate", "Vyplňte datum splatnosti.");
  else if (input.dueDate < input.issueDate)
    result.push({
      field: "invoice.dueDate",
      code: "before_issue_date",
      message: "Splatnost nemůže předcházet vystavení.",
    });
  if (supplier.vatStatus === "payer" && !input.taxDate)
    required("taxDate", "Vyplňte datum zdanitelného plnění.");
  if (input.paymentMethod === "bank" && !invoiceBankAccount(input))
    required("supplier.fields.bankAccount", "Doplňte bankovní účet dodavatele.");
  if (!input.items.length) required("items", "Přidejte alespoň jednu položku.");
  for (const [index, item] of input.items.entries()) {
    if (!item.name.trim()) required(`items.${index}.name`, "U každé položky vyplňte popis.");
  }
  return result;
}

export function invoiceIssues(input: InvoiceInput): string[] {
  return [...new Set(invoiceProblems(input).map(({ message }) => message))];
}

export function invoiceBlockers(
  input: InvoiceInput,
  { issued, historical }: { issued?: Invoice; historical?: boolean } = {}
): Blocker[] {
  const blockers: Blocker[] = invoiceProblems(input).map(({ field, code }) => ({ field, code }));
  if (!historical && invalidInvoiceAccount(input, issued)) {
    blockers.push({
      field: input.bankAccountOverride
        ? "invoice.bankAccountOverride"
        : "invoice.supplier.fields.bankAccount",
      code: "invalid_bank_account",
    });
  }
  return blockers;
}
