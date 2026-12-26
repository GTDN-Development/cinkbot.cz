import { z } from "zod";
import { catalogRecord, customerRecord, type CatalogItem, type Customer } from "./directory.ts";
import { supplierSettings, type SupplierSettings } from "./supplier.ts";

// Only allow invoice fields across this boundary. In particular, never copy customer
// notes, numbering settings or message templates into a document.
const billing = z.object(customerRecord.shape).pick({
  name: true,
  ico: true,
  dic: true,
  street: true,
  postalCode: true,
  city: true,
  email: true,
  phone: true,
});
const settings = supplierSettings.shape;
const supplier = billing
  .extend({
    subtitle: settings.subtitle,
    registry: settings.registry,
    bankAccount: settings.bankAccount,
    vatStatus: settings.vatStatus,
  })
  .refine((value) => value.vatStatus === "nonpayer" || value.dic !== "", {
    path: ["dic"],
    message: "A VAT ID is required for the selected VAT status.",
  });
const item = z.object(catalogRecord.shape).pick({
  name: true,
  description: true,
  unit: true,
  priceHalere: true,
});

const link = {
  organizationId: settings.organizationId,
  // JSON snapshots must match the canonical UUIDs returned by PostgreSQL.
  sourceId: customerRecord.shape.id.toLowerCase(),
  sourceVersion: customerRecord.shape.version,
};

export const draftSnapshot = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("supplier"),
    organizationId: settings.organizationId,
    sourceVersion: settings.version,
    fields: supplier,
  }),
  z.strictObject({ kind: z.literal("customer"), ...link, fields: billing }),
  z.strictObject({ kind: z.literal("catalog"), ...link, fields: item }),
]);

type Snapshot = z.output<typeof draftSnapshot>;
type Change = { field: string; before: string | number; after: string | number };

export function copySupplier(organizationId: string, record: SupplierSettings) {
  const source = supplierSettings.parse(record);
  if (source.organizationId !== organizationId) throw new RangeError("Wrong supplier profile.");
  return {
    kind: "supplier" as const,
    organizationId,
    sourceVersion: source.version,
    fields: supplier.parse(source),
  };
}

function directoryLink(organizationId: string, source: Customer | CatalogItem) {
  if (source.organizationId !== organizationId || source.archived) {
    throw new RangeError("Choose an active record from this profile.");
  }
  return { organizationId, sourceId: source.id, sourceVersion: source.version };
}

export function copyCustomer(organizationId: string, record: Customer) {
  const source = customerRecord.parse(record);
  return {
    kind: "customer" as const,
    ...directoryLink(organizationId, source),
    fields: billing.parse(source),
  };
}

// Quantity and the VAT rate belong to the draft line, outside the refreshable copy.
export function copyCatalogItem(organizationId: string, record: CatalogItem) {
  const source = catalogRecord.parse(record);
  return {
    kind: "catalog" as const,
    ...directoryLink(organizationId, source),
    fields: item.parse(source),
  };
}

export function previewRefresh(saved: Snapshot, latest: Snapshot) {
  const current = draftSnapshot.parse(saved);
  const next = draftSnapshot.parse(latest);
  if (
    current.kind !== next.kind ||
    current.organizationId !== next.organizationId ||
    ("sourceId" in current && (!("sourceId" in next) || current.sourceId !== next.sourceId)) ||
    next.sourceVersion < current.sourceVersion
  ) {
    throw new RangeError("Cannot refresh from a different or older source.");
  }
  const fields: Record<string, string | number> = current.fields;
  const changes: Change[] = [];
  for (const [field, after] of Object.entries(next.fields)) {
    const before = fields[field];
    if (before !== after) changes.push({ field, before, after });
  }
  return {
    kind: next.kind,
    organizationId: next.organizationId,
    sourceId: "sourceId" in next ? next.sourceId : next.organizationId,
    sourceVersion: next.sourceVersion,
    changes,
  };
}

// Re-read the source before applying a selection. The caller also checks the draft
// version when persisting. Never assign caller-supplied values to a snapshot.
export function applyRefresh<T extends Snapshot>(
  saved: T,
  latest: Snapshot,
  selection: ReturnType<typeof previewRefresh>
): Extract<Snapshot, { kind: T["kind"] }> {
  const preview = previewRefresh(saved, latest);
  if (
    selection.kind !== preview.kind ||
    selection.organizationId !== preview.organizationId ||
    selection.sourceId !== preview.sourceId ||
    selection.sourceVersion !== preview.sourceVersion
  ) {
    throw new RangeError("Stale source version.");
  }
  const fields: Record<string, string | number> = { ...saved.fields };
  for (const change of selection.changes) {
    const current = preview.changes.find(({ field }) => field === change.field);
    if (!current || current.before !== change.before || current.after !== change.after) {
      throw new RangeError("Review the current changes before applying them.");
    }
    fields[current.field] = current.after;
  }
  const sourceVersion = selection.changes.length ? preview.sourceVersion : saved.sourceVersion;
  return draftSnapshot.parse({ ...saved, sourceVersion, fields }) as Extract<
    Snapshot,
    { kind: T["kind"] }
  >;
}
