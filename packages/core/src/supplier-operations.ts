import { and, eq } from "drizzle-orm";
import { organization, supplierSettings as settings } from "@cinkbot/db";
import { businessInput, defineOperation, OperationError } from "./operations.ts";
import { defaultSupplierSettings, supplierSettings } from "./supplier.ts";

export const readSupplierSettings = defineOperation({
  name: "read_supplier_settings",
  description: "Read a supplier's billing details and invoice defaults.",
  permission: "supplier:manage",
  kind: "read",
  input: businessInput,
  output: supplierSettings,
  async run({ tx, business }) {
    const [row] = await tx.select().from(settings).where(eq(settings.organizationId, business.id));
    return row
      ? { ...row, name: business.name }
      : defaultSupplierSettings(business.id, business.name);
  },
});

export const updateSupplierSettings = defineOperation({
  name: "update_supplier_settings",
  description: "Save a supplier's billing details and invoice defaults at the expected version.",
  permission: "supplier:manage",
  kind: "write",
  input: supplierSettings,
  output: supplierSettings,
  async run({ tx, business }, { version, name, organizationId, ...fields }) {
    const values = { ...fields, version: version + 1 };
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
    return { ...saved, name };
  },
});
