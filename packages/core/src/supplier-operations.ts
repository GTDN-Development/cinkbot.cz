import { z } from "zod";
import { and, desc, eq, isNull, notInArray, or, sql } from "drizzle-orm";
import {
  bankConnection,
  invoice,
  organization,
  recurringInvoice,
  supplierSettings as settings,
} from "@cinkbot/db";
import { businessInput, defineOperation, OperationError, type Transaction } from "./operations.ts";
import { storeLogo } from "./logos.ts";
import { updateBusinessProfile } from "./profile-slugs.ts";
import {
  currentYear,
  defaultSupplierSettings,
  formatInvoiceNumber,
  supplierSettings,
  billingProfile,
  billingProfileFields,
  supplierWrite,
  checkSupplierWrite,
  invoiceImageChanges,
  type SupplierSettings,
} from "./supplier.ts";

export { pragueToday } from "./supplier.ts";

// The operation's organization lock serializes issuance and changes to the starting number.
// Reading a preview reserves nothing, and a new year starts with its own sequence.
export async function nextSequence(tx: Transaction, supplier: SupplierSettings, year: number) {
  const { organizationId, numberDigits } = supplier;
  const automatic = tx
    .select({ sequence: invoice.sequence })
    .from(invoice)
    .where(and(eq(invoice.organizationId, organizationId), eq(invoice.seriesYear, year)))
    .orderBy(desc(invoice.sequence))
    .limit(1);
  // Keep the original automatic reservation. Only manually chosen numbers
  // (imports and corrections) additionally reserve a matching series suffix.
  const prefix = formatInvoiceNumber({ ...supplier, nextNumber: 1 }, year).slice(0, -numberDigits);
  const pattern = `^([0-9]{${numberDigits}}|[1-9][0-9]{${numberDigits - 1},5})$`;
  const [last] = await tx
    .select({
      automatic: sql<number | null>`(${automatic})`,
      occupied: sql<number | null>`max(substring(
        substr(${invoice.number}, char_length(${prefix}) + 1) from ${pattern}
      )::int)`,
    })
    .from(invoice)
    .where(
      and(
        eq(invoice.organizationId, organizationId),
        or(isNull(invoice.seriesYear), eq(invoice.numberCorrected, true)),
        sql`starts_with(${invoice.number}, ${prefix})`
      )
    );
  return Math.max(last.automatic ?? 0, last.occupied ?? 0) + 1;
}

export async function supplierForYear(
  tx: Transaction,
  business: { id: string; name: string },
  year: number,
  includeSequence = true,
  row?: typeof settings.$inferSelect | null
) {
  // Invoice validation already joined settings. A null row means the profile
  // uses defaults, whereas callers omitting the row still need a lookup.
  if (row === undefined)
    [row] = await tx.select().from(settings).where(eq(settings.organizationId, business.id));
  if (row && row.organizationId !== business.id) throw new OperationError("conflict");
  const { pastSeriesStarts, ...stored } = row ?? {};
  const start = row?.seriesYear === year ? row.nextNumber : (pastSeriesStarts?.[year] ?? 1);
  const supplier = supplierSettings.parse({
    ...(row ? stored : defaultSupplierSettings(business.id, business.name)),
    name: business.name,
    seriesYear: year,
    nextNumber: start,
    organizationId: business.id,
  });
  // Historical imports and corrections do not allocate a number. Avoid scanning
  // a growing history for each row in those batches.
  const nextNumber = includeSequence
    ? Math.max(start, await nextSequence(tx, supplier, year))
    : start;
  supplier.nextNumber = Math.min(nextNumber, 999999);
  return { supplier, nextNumber };
}

export const readSupplierSettings = defineOperation({
  name: "read_supplier_settings",
  description: "Read a supplier's billing details and invoice defaults.",
  permission: "supplier:manage",
  kind: "read",
  input: businessInput,
  output: supplierSettings,
  async run({ tx, business }) {
    return (await supplierForYear(tx, business, currentYear())).supplier;
  },
});

// Only fetch the counts when an owner actually previews a change. Reading
// the impact never updates a document, its source version or a schedule.
export const previewVatChange = defineOperation({
  name: "preview_vat_change",
  description:
    "Count drafts with another VAT status and active schedules with incompatible VAT rates.",
  permission: "supplier:read",
  additionalPermissions: ["invoice:read"],
  kind: "read",
  input: businessInput.extend({ vatStatus: supplierSettings.shape.vatStatus }),
  output: z.object({ drafts: z.int().nonnegative(), recurring: z.int().nonnegative() }),
  async run({ tx }, { organizationId, vatStatus }) {
    const [counts] = await tx
      .select({
        drafts: tx.$count(
          invoice,
          and(
            eq(invoice.organizationId, organizationId),
            isNull(invoice.number),
            sql`${invoice.supplier} #>> '{fields,vatStatus}' <> ${vatStatus}`
          )
        ),
        recurring: tx.$count(
          recurringInvoice,
          and(
            eq(recurringInvoice.organizationId, organizationId),
            eq(recurringInvoice.status, "active"),
            sql`(${recurringInvoice.terms} ->> 'payer')::boolean <> ${vatStatus === "payer"}`
          )
        ),
      })
      .from(organization)
      .where(eq(organization.id, organizationId));
    return counts;
  },
});

// All profile edits share a single optimistic version, including changes to the name.
// A delegated patch must not store a calculated sequence or reset the active series.
export async function saveSettings(
  tx: Transaction,
  business: { id: string; name: string },
  name: string,
  version: number,
  values: Omit<typeof settings.$inferInsert, "organizationId">,
  changes: Partial<typeof values> = values
) {
  const organizationId = business.id;
  const [saved] =
    version === 0
      ? await tx
          .insert(settings)
          .values({ ...values, organizationId })
          .onConflictDoNothing()
          .returning()
      : await tx
          .update(settings)
          .set(changes)
          .where(and(eq(settings.organizationId, organizationId), eq(settings.version, version)))
          .returning();
  if (!saved) throw new OperationError("conflict");
  if (business.name !== name) {
    await tx.update(organization).set({ name }).where(eq(organization.id, organizationId));
  }
  const { pastSeriesStarts: _, ...record } = saved;
  return record;
}

const settingsInput = supplierWrite.safeExtend(invoiceImageChanges);
type SettingsInput = z.output<typeof settingsInput>;
type SettingsContext = { tx: Transaction; business: { id: string; name: string } };

async function checkSettings(
  { tx, business }: SettingsContext,
  { version, ...fields }: SettingsInput
) {
  const year = currentYear();
  // A settings version can remain unchanged across New Year. Never apply
  // December's displayed next number to a fresh January series.
  if (fields.seriesYear !== year) throw new OperationError("conflict");
  const [row] = await tx.select().from(settings).where(eq(settings.organizationId, business.id));
  const { supplier } = await supplierForYear(tx, business, year, true, row ?? null);
  if (version !== supplier.version || fields.nextNumber < supplier.nextNumber)
    throw new OperationError("conflict");
  const { issues, accounts } = checkSupplierWrite(fields, supplier);
  if (issues.length) throw new OperationError("invalid_input", issues);

  // A settings form may echo the current reference, never attach a guessed key.
  // Check both membership and version before decoding an image or writing to S3.
  const appearance = { ...(fields.appearance ?? supplier.appearance) };

  for (const key of ["logoId", "stampId"] as const) {
    if (appearance[key] != null && appearance[key] !== supplier.appearance[key])
      throw new OperationError("invalid_input");
  }
  return { year, row, supplier, appearance, accounts };
}

async function commitSettings(
  context: SettingsContext,
  input: SettingsInput,
  uploaded: { logoId?: string; stampId?: string } = {}
) {
  const { tx, business } = context;
  const { version, name, organizationId, logoChange, stampChange, ...fields } = input;
  const {
    year,
    row,
    supplier,
    appearance,
    accounts: registered,
  } = await checkSettings(context, input);
  const changes = { logoId: logoChange, stampId: stampChange };
  for (const key of ["logoId", "stampId"] as const) {
    const change = changes[key];
    const previous = supplier.appearance[key];
    if (change) {
      const id = uploaded[key];
      if (!id) throw new OperationError("invalid_input");
      appearance[key] = id;
    } else if (change === undefined && previous) appearance[key] = previous;
    else delete appearance[key];
  }
  // Keep past, manually raised floors even when a year had no issued invoice.
  // Normal saves and issuance need no additional database round trip.
  const values = {
    ...fields,
    ...registered,
    seriesYear: year,
    appearance,
    version: version + 1,
    ...(row && row.seriesYear !== year && row.nextNumber > 1
      ? { pastSeriesStarts: { ...row.pastSeriesStarts, [row.seriesYear]: row.nextNumber } }
      : {}),
  };
  const record = await saveSettings(tx, business, name, version, values);
  const updated = supplierSettings.parse({ ...record, name });
  // A removed account must lose its routing address and private balance in
  // this transaction, even if the mail listener is currently disabled.
  const accounts = [updated.bankAccount, ...updated.additionalBankAccounts];
  const previous = [supplier.bankAccount, ...supplier.additionalBankAccounts];
  if (previous.some((account) => account && !accounts.includes(account))) {
    await tx
      .delete(bankConnection)
      .where(
        and(
          eq(bankConnection.organizationId, organizationId),
          notInArray(bankConnection.account, accounts)
        )
      );
  }
  // Changing the active series may bring historical numbers into scope.
  if (formatInvoiceNumber(updated, year) !== formatInvoiceNumber(supplier, year)) {
    updated.nextNumber = Math.min(
      999999,
      Math.max(updated.nextNumber, await nextSequence(tx, updated, year))
    );
  }
  return updated;
}

export const updateSupplierSettings = defineOperation({
  name: "update_supplier_settings",
  description: "Save a supplier's billing details and invoice defaults at the expected version.",
  permission: "supplier:manage",
  kind: "write",
  input: settingsInput,
  output: supplierSettings,
  stage(input) {
    const { organizationId, logoChange, stampChange } = input;
    if (!logoChange && !stampChange) return;
    return {
      async check(context) {
        await checkSettings(context, input);
      },
      async prepare() {
        // Never delete an uncommitted content-addressed object here. A previous
        // invoice or a concurrent save may reference exactly the same bytes.
        const logoId = logoChange ? await storeLogo(organizationId, logoChange) : undefined;
        const stampId = stampChange ? await storeLogo(organizationId, stampChange) : undefined;
        return (context, values) => commitSettings(context, values, { logoId, stampId });
      },
    };
  },
  run: commitSettings,
});

export const updateBillingProfile = defineOperation({
  name: "save_billing_profile",
  description: "Save the profile address, avatar, color and supplier details together.",
  permission: "supplier:manage",
  kind: "write",
  input: businessInput
    .extend({
      settings: supplierWrite,
      profile: updateBusinessProfile.input.omit({ organizationId: true }),
    })
    .refine(({ organizationId, settings }) => settings.organizationId === organizationId),
  output: supplierSettings,
  async run(context, { organizationId, settings, profile }) {
    // Both writes share the authorized organization lock and roll back on either conflict.
    await updateBusinessProfile.run(context, { organizationId, ...profile });
    return updateSupplierSettings.run(context, settings);
  },
});

export const readBillingProfile = defineOperation({
  name: "read_billing_profile",
  description:
    "Read this profile's current supplier identity, VAT status, contact details and version. For historical details use read_invoice instead.",
  permission: "supplier:read",
  kind: "read",
  input: businessInput,
  output: billingProfile,
  async run({ tx, business }) {
    const { supplier } = await supplierForYear(tx, business, currentYear(), false);
    return billingProfile.parse(supplier);
  },
});

export const patchBillingProfile = defineOperation({
  name: "update_billing_profile",
  description:
    "Update only the specified supplier fields for future invoices, including recurring invoices. Email also sets Reply-To. Changing VAT payer status requires reviewing recurring templates. Existing invoices and drafts stay unchanged. Never use for historical corrections. Read first and confirm changes of legal identity with the owner.",
  permission: "supplier:write",
  additionalPermissions: ["supplier:read"],
  kind: "write",
  input: businessInput.extend({
    version: supplierSettings.shape.version.describe("Current version from read_billing_profile."),
    changes: billingProfileFields
      .partial()
      .refine((value) => Object.values(value).some((field) => field !== undefined))
      .describe(
        "Only fields to update. Omitted values are preserved. Empty string clears an optional field. Supply DIČ for payer or identified status."
      ),
  }),
  output: billingProfile,
  async run({ tx, business }, { version, changes }) {
    const year = currentYear();
    const { supplier } = await supplierForYear(tx, business, year, false);
    if (version !== supplier.version) throw new OperationError("conflict");
    const updated = supplierSettings.safeParse({ ...supplier, ...changes });
    if (!updated.success)
      throw new OperationError(
        "invalid_input",
        updated.error.issues.map(({ path, code }) => ({ field: "changes." + path.join("."), code }))
      );
    const { name, organizationId: _, ...fields } = updated.data;
    const { name: _name, ...changed } = changes;
    if (
      name === business.name &&
      (Object.keys(changed) as (keyof typeof changed)[]).every(
        (key) => changed[key] === supplier[key]
      )
    )
      return billingProfile.parse(supplier);
    const nextVersion = version + 1;
    const record = await saveSettings(
      tx,
      business,
      name,
      version,
      { ...fields, version: nextVersion },
      { ...changed, version: nextVersion }
    );
    return billingProfile.parse({ ...record, name });
  },
});
