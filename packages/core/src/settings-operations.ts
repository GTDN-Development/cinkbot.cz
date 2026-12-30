import { eq } from "drizzle-orm";
import { z } from "zod";
import { supplierSettings as storedSettings } from "@cinkbot/db";
import {
  accountingPreferences,
  flatTaxAdvances,
  type AccountingPreferences,
} from "./accounting.ts";
import { readAccountingSettings, updateAccountingSettings } from "./accounting-operations.ts";
import { logoDigest, putLogo } from "./logo-storage.ts";
import { LogoError, normalizeLogo } from "./logos.ts";
import {
  businessInput,
  defineOperation,
  OperationError,
  type OperationContext,
} from "./operations.ts";
import {
  checkSupplierWrite,
  currentYear,
  formatInvoiceNumber,
  formatVariableSymbol,
  invoiceAppearance,
  logoChange,
  pragueToday,
  supplierSettings,
  supplierWrite,
  type SupplierSettings,
} from "./supplier.ts";
import { nextSequence, saveSettings, supplierForYear } from "./supplier-operations.ts";

// Explicit allowlists in both directions. Use the write schema without read-time
// defaults so a partial change never fills in another field on an older profile.
const fields = supplierWrite.shape;
const defaults = z.object({
  dueDays: fields.dueDays,
  defaultPaymentMethod: fields.defaultPaymentMethod.unwrap(),
  defaultUnit: fields.defaultUnit.unwrap(),
  defaultIntro: fields.defaultIntro.unwrap(),
  emailSubject: fields.emailSubject.unwrap(),
  emailTemplate: fields.emailTemplate,
  reminderSubject: fields.reminderSubject.unwrap(),
  reminderTemplate: fields.reminderTemplate.unwrap(),
});
const numbering = z.object({
  numberFormat: fields.numberFormat,
  numberPrefix: fields.numberPrefix,
  numberDigits: fields.numberDigits.unwrap(),
  numberSeparator: fields.numberSeparator.unwrap(),
  nextNumber: fields.nextNumber,
  variableSymbol: fields.variableSymbol,
});
const appearance = invoiceAppearance.pick({ template: true, color: true, qrPayment: true }).strip();
const accounting = z.object({
  method: accountingPreferences.shape.method,
  band: accountingPreferences.shape.band,
  format: accountingPreferences.shape.format,
});
const revision = {
  version: fields.version,
  seriesYear: fields.seriesYear.unwrap(),
  accountingVersion: accountingPreferences.shape.version,
};
const settings = z.strictObject({
  ...revision,
  defaults,
  numbering,
  appearance: appearance.extend({ hasLogo: z.boolean(), hasStamp: z.boolean() }),
  accounting,
  nextInvoiceNumber: z.string().nullable().describe("Null if this year's sequence is exhausted."),
  nextVariableSymbol: z.string().nullable(),
  flatTaxAdvances: z
    .array(
      z.strictObject({
        month: z.string(),
        amountCzk: z.int(),
        withEetOffCzk: z.int().optional(),
        source: z.url(),
      })
    )
    .describe(
      "Published monthly references for the chosen band. Never a determination of eligibility or a payment instruction."
    ),
});

const nonempty = (value: object) => Object.values(value).some((field) => field !== undefined);
const image = logoChange.describe(
  "Base64 PNG, JPEG, WebP or SVG, up to 2 MiB. No URL or data prefix. Null removes the image. Omit to keep it."
);
const patch = businessInput.extend({
  ...revision,
  changes: z
    .strictObject({
      defaults: defaults.partial().strict().refine(nonempty).optional(),
      numbering: numbering.partial().strict().refine(nonempty).optional(),
      appearance: appearance.partial().strict().refine(nonempty).optional(),
      accounting: accounting.partial().strict().refine(nonempty).optional(),
      logoChange: image,
      stampChange: image,
    })
    .refine(nonempty),
});
type Patch = z.output<typeof patch>;
type Images = { logoId?: string | null; stampId?: string | null };

async function readCurrent(context: OperationContext) {
  const { tx, business } = context;
  const organizationId = business.id;
  const [row] = await tx
    .select()
    .from(storedSettings)
    .where(eq(storedSettings.organizationId, organizationId));
  const current = await supplierForYear(tx, business, currentYear(), true, row ?? null);
  const preferences = await readAccountingSettings.run(context, { organizationId });
  return { ...current, preferences, row };
}

function project({
  supplier,
  nextNumber,
  preferences,
}: {
  supplier: SupplierSettings;
  nextNumber: number;
  preferences: AccountingPreferences;
}) {
  const { version, seriesYear, appearance: design } = supplier;
  const available = nextNumber <= 999999;
  return {
    version,
    seriesYear,
    accountingVersion: preferences.version,
    defaults: defaults.parse(supplier),
    numbering: numbering.parse(supplier),
    appearance: {
      ...appearance.parse(design),
      hasLogo: !!design.logoId,
      hasStamp: !!design.stampId,
    },
    accounting: accounting.parse(preferences),
    nextInvoiceNumber: available ? formatInvoiceNumber(supplier, seriesYear) : null,
    nextVariableSymbol:
      available && supplier.variableSymbol ? formatVariableSymbol(supplier, seriesYear) : null,
    flatTaxAdvances:
      preferences.method === "flat-tax" && preferences.band
        ? flatTaxAdvances(pragueToday().slice(0, 7), preferences.band)
        : [],
  };
}

export const readInvoiceSettings = defineOperation({
  name: "read_invoice_settings",
  description:
    "Read invoice defaults, numbering, appearance and accounting preferences. The next number is not reserved. Keep version, accountingVersion and seriesYear for a preview or update.",
  kind: "read",
  permission: "settings:read",
  input: businessInput,
  output: settings,
  async run(context) {
    return project(await readCurrent(context));
  },
});

function changedKeys<T extends object>(original: T, proposed: T) {
  return (Object.keys(proposed) as (keyof T)[]).filter((key) => proposed[key] !== original[key]);
}

async function proposal(context: OperationContext, input: Patch, images: Images = {}) {
  const current = await readCurrent(context);
  const { supplier, preferences } = current;
  const { changes, version, seriesYear, accountingVersion } = input;
  if (
    version !== supplier.version ||
    seriesYear !== supplier.seriesYear ||
    accountingVersion !== preferences.version ||
    (changes.numbering?.nextNumber !== undefined &&
      changes.numbering.nextNumber < supplier.nextNumber)
  )
    throw new OperationError("conflict");

  const design = { ...supplier.appearance, ...changes.appearance };
  for (const key of ["logoId", "stampId"] as const) {
    if (images[key] === null) delete design[key];
    else if (images[key]) design[key] = images[key];
  }
  const parsed = supplierSettings.safeParse({
    ...supplier,
    ...changes.defaults,
    ...changes.numbering,
    appearance: design,
  });
  if (!parsed.success)
    throw new OperationError("invalid_input", [
      { field: "changes.numbering.numberPrefix", code: "invalid_prefix" },
    ]);
  const updated = parsed.data;
  const prefixProblem = checkSupplierWrite(updated, supplier).issues.find(
    (issue) => issue.field === "numberPrefix"
  );
  if (prefixProblem)
    throw new OperationError("invalid_input", [
      { ...prefixProblem, field: "changes.numbering.numberPrefix" },
    ]);

  const method = changes.accounting?.method;
  const accountingResult = accountingPreferences.safeParse({
    ...preferences,
    ...(method !== undefined && method !== "flat-tax" ? { band: null } : {}),
    ...changes.accounting,
  });
  if (!accountingResult.success)
    throw new OperationError("invalid_input", [
      { field: "changes.accounting.band", code: "invalid_band" },
    ]);

  const seriesChanged =
    updated.numberDigits !== supplier.numberDigits ||
    formatInvoiceNumber(updated, seriesYear) !== formatInvoiceNumber(supplier, seriesYear);
  const nextNumber = seriesChanged
    ? Math.max(updated.nextNumber, await nextSequence(context.tx, updated, seriesYear))
    : current.nextNumber;
  updated.nextNumber = Math.min(nextNumber, 999999);
  const before = project(current);
  const proposed = { supplier: updated, nextNumber, preferences: accountingResult.data };
  const after = project(proposed);
  const supplierChanges = [
    ...changedKeys(before.defaults, after.defaults).map((key) => "defaults." + key),
    ...changedKeys(before.numbering, after.numbering).map((key) => "numbering." + key),
    ...changedKeys(appearance.parse(supplier.appearance), appearance.parse(design)).map(
      (key) => "appearance." + key
    ),
    ...(supplier.appearance.logoId !== design.logoId ? ["logoChange"] : []),
    ...(supplier.appearance.stampId !== design.stampId ? ["stampChange"] : []),
  ];
  const accountingChanges = changedKeys(before.accounting, after.accounting).map(
    (key) => "accounting." + key
  );
  return { current, proposed, seriesChanged, before, after, supplierChanges, accountingChanges };
}

async function preview(context: OperationContext, input: Patch, images?: Images) {
  const { before, after, supplierChanges, accountingChanges } = await proposal(
    context,
    input,
    images
  );
  return { before, after, changedFields: [...supplierChanges, ...accountingChanges] };
}

async function save(context: OperationContext, input: Patch, images?: Images) {
  const { current, proposed, seriesChanged, supplierChanges, accountingChanges } = await proposal(
    context,
    input,
    images
  );
  const { version, changes, seriesYear } = input;
  if (supplierChanges.length) {
    const { name: _name, organizationId: _, ...values } = proposed.supplier;
    const { row } = current;
    // Keep an unrelated edit from persisting a derived next number or touching
    // old account labels, addresses, identity or a prior year's starting number.
    const { nextNumber: _next, ...series } = changes.numbering ?? {};
    const saved = await saveSettings(
      context.tx,
      context.business,
      context.business.name,
      version,
      { ...values, version: version + 1 },
      {
        ...changes.defaults,
        ...series,
        ...(changes.appearance || images ? { appearance: values.appearance } : {}),
        ...(seriesChanged
          ? {
              seriesYear,
              nextNumber: changes.numbering?.nextNumber ?? current.supplier.nextNumber,
              ...(row && row.seriesYear !== seriesYear && row.nextNumber > 1
                ? {
                    pastSeriesStarts: { ...row.pastSeriesStarts, [row.seriesYear]: row.nextNumber },
                  }
                : {}),
            }
          : {}),
        version: version + 1,
      }
    );
    proposed.supplier.version = saved.version;
  }
  if (accountingChanges.length)
    proposed.preferences = await updateAccountingSettings.run(context, proposed.preferences);
  return project(proposed);
}

// Validate both files before storing either. Only normalized, profile-scoped
// PNGs leave memory. The preview computes the same digests without a PUT.
function stageImages<T>(
  input: Patch,
  persist: boolean,
  run: (context: OperationContext, values: Patch, images: Images) => Promise<T>
) {
  const { logoChange, stampChange } = input.changes;
  if (!logoChange && !stampChange) return;
  return {
    async check(context: OperationContext) {
      await proposal(context, input);
    },
    async prepare() {
      const images: Images = {};
      const uploads: { key: keyof Images; png: Buffer }[] = [];
      for (const [field, key] of [
        ["logoChange", "logoId"],
        ["stampChange", "stampId"],
      ] as const) {
        const image = input.changes[field];
        if (image === null) images[key] = null;
        if (!image) continue;
        try {
          uploads.push({ key, png: await normalizeLogo(image) });
        } catch (error) {
          if (!(error instanceof LogoError)) throw error;
          throw new OperationError("invalid_input", [
            { field: "changes." + field, code: error.code },
          ]);
        }
      }
      for (const { key, png } of uploads)
        images[key] = persist ? await putLogo(input.organizationId, png) : logoDigest(png);
      return (context: OperationContext, values: Patch) => run(context, values, images);
    },
  };
}

function removals({ changes }: Patch): Images | undefined {
  if (changes.logoChange || changes.stampChange) throw new OperationError("invalid_input");
  if (changes.logoChange === null || changes.stampChange === null)
    return { logoId: changes.logoChange, stampId: changes.stampChange };
}

export const previewInvoiceSettings = defineOperation({
  name: "preview_invoice_settings",
  description:
    "Validate a settings patch including images. Compare the next number, appearance, defaults and accounting preferences. Saves nothing, uploads nothing and reserves no number. Existing documents are unchanged.",
  kind: "read",
  permission: "settings:read",
  input: patch,
  output: z.strictObject({ before: settings, after: settings, changedFields: z.array(z.string()) }),
  stage: (input) => stageImages(input, false, preview),
  run: (context, input) => preview(context, input, removals(input)),
});

export const patchInvoiceSettings = defineOperation({
  name: "update_invoice_settings",
  description:
    "Apply only the supplied settings for future invoicing. Review preview_invoice_settings first and reuse its input. Clearing or replacing a logo or stamp preserves issued documents. Supplier identity, VAT status and bank accounts are separate.",
  kind: "write",
  permission: "settings:write",
  additionalPermissions: ["settings:read"],
  input: patch,
  output: settings,
  stage: (input) => stageImages(input, true, save),
  run: (context, input) => save(context, input, removals(input)),
});
