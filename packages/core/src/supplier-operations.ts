import { and, desc, eq } from "drizzle-orm";
import { invoice, organization, supplierSettings as settings } from "@cinkbot/db";
import { businessInput, defineOperation, OperationError, type Transaction } from "./operations.ts";
import { storeLogo } from "./logos.ts";
import { updateBusinessProfile } from "./profile-slugs.ts";
import {
  defaultSupplierSettings,
  supplierSettings,
  supplierWrite,
  invoiceImageChanges,
} from "./supplier.ts";

export function pragueToday() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Prague",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function currentYear() {
  return Number(pragueToday().slice(0, 4));
}

// The operation's organization lock serializes issuance and changes to the starting number.
// Reading a preview reserves nothing, and a new year starts with its own sequence.
async function nextSequence(tx: Transaction, organizationId: string, year: number) {
  const [last] = await tx
    .select({ sequence: invoice.sequence })
    .from(invoice)
    .where(and(eq(invoice.organizationId, organizationId), eq(invoice.seriesYear, year)))
    .orderBy(desc(invoice.sequence))
    .limit(1);
  return (last?.sequence ?? 0) + 1;
}

export async function supplierForYear(
  tx: Transaction,
  business: { id: string; name: string },
  year: number
) {
  const [row] = await tx.select().from(settings).where(eq(settings.organizationId, business.id));
  const start = row?.seriesYear === year ? row.nextNumber : 1;
  const nextNumber = Math.max(start, await nextSequence(tx, business.id, year));
  const { seriesYear: _, ...stored } = row ?? {};
  const supplier = supplierSettings.parse({
    ...(row ? stored : defaultSupplierSettings(business.id, business.name)),
    name: business.name,
    nextNumber: Math.min(nextNumber, 999999),
    organizationId: business.id,
  });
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

export const updateSupplierSettings = defineOperation({
  name: "update_supplier_settings",
  description: "Save a supplier's billing details and invoice defaults at the expected version.",
  permission: "supplier:manage",
  kind: "write",
  input: supplierWrite.safeExtend(invoiceImageChanges),
  output: supplierSettings,
  async run(
    { tx, business },
    { version, name, organizationId, logoChange, stampChange, ...fields }
  ) {
    const year = currentYear();
    const { supplier } = await supplierForYear(tx, business, year);
    if (version !== supplier.version || fields.nextNumber < supplier.nextNumber)
      throw new OperationError("conflict");

    // A settings form may echo the current reference, never attach a guessed key.
    // Check both membership and version before decoding an image or writing to S3.
    const appearance = { ...(fields.appearance ?? supplier.appearance) };
    const changes = { logoId: logoChange, stampId: stampChange };
    for (const key of ["logoId", "stampId"] as const) {
      if (appearance[key] != null && appearance[key] !== supplier.appearance[key])
        throw new OperationError("invalid_input");
    }
    for (const key of ["logoId", "stampId"] as const) {
      const change = changes[key];
      const previous = supplier.appearance[key];
      if (change) appearance[key] = await storeLogo(organizationId, change);
      else if (change === undefined && previous) appearance[key] = previous;
      else delete appearance[key];
    }
    const values = { ...fields, appearance, version: version + 1, seriesYear: year };
    const [saved] =
      version === 0
        ? await tx
            .insert(settings)
            .values({ ...values, organizationId })
            .onConflictDoNothing()
            .returning()
        : await tx
            .update(settings)
            .set(values)
            .where(and(eq(settings.organizationId, organizationId), eq(settings.version, version)))
            .returning();
    if (!saved) throw new OperationError("conflict");
    if (business.name !== name) {
      await tx.update(organization).set({ name }).where(eq(organization.id, organizationId));
    }
    const { seriesYear: _, ...record } = saved;
    return supplierSettings.parse({ ...record, name });
  },
});

export const updateBillingProfile = defineOperation({
  name: "update_billing_profile",
  description: "Save the profile address, avatar and supplier details together.",
  permission: "supplier:manage",
  kind: "write",
  input: businessInput
    .extend({
      settings: supplierSettings,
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
