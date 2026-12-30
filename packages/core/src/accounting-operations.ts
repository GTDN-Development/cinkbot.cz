import { and, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { accountingExport, accountingSettings, invoice } from "@cinkbot/db";
import { accountingPreferences, exportFormat, exportLimits } from "./accounting.ts";
import { invoiceExport, invoiceExportInput } from "./invoice.ts";
import { exportInvoices, invoicePeriod } from "./invoice-operations.ts";
import { businessInput, defineOperation, OperationError, type Transaction } from "./operations.ts";

export const readAccountingSettings = defineOperation({
  name: "read_accounting_settings",
  description: "Read this business's accounting preferences.",
  permission: "supplier:manage",
  kind: "read",
  input: businessInput,
  output: accountingPreferences,
  async run({ tx }, { organizationId }) {
    const [saved] = await tx
      .select()
      .from(accountingSettings)
      .where(eq(accountingSettings.organizationId, organizationId));
    return (
      saved ?? { organizationId, version: 0, method: null, band: null, format: "bundle" as const }
    );
  },
});

export const updateAccountingSettings = defineOperation({
  name: "update_accounting_settings",
  description: "Set the accounting method and preferred file format for this business.",
  permission: "supplier:manage",
  kind: "write",
  input: accountingPreferences,
  output: accountingPreferences,
  async run(context, input) {
    // All profile writes hold the organization lock.
    const current = await readAccountingSettings.run(context, input);
    if (current.version !== input.version) throw new OperationError("conflict");
    const values = { ...input, version: input.version + 1 };
    await context.tx
      .insert(accountingSettings)
      .values(values)
      .onConflictDoUpdate({ target: accountingSettings.organizationId, set: values });
    return values;
  },
});

type Selection = z.output<typeof invoiceExportInput>;
export function isFullExport(input: Selection) {
  return !input.selected && !input.search && !input.tag && input.status === "issued";
}
const documentRef = z.strictObject({
  id: z.uuid(),
  number: z.string(),
  version: z.int().positive(),
});
type DocumentRef = z.infer<typeof documentRef>;
const comparison = z.strictObject({
  exportedAt: z.iso.datetime(),
  total: z.int().nonnegative().describe("Changed documents across all pages."),
  changes: z
    .array(
      documentRef.extend({
        kind: z.enum(["added", "revised", "moved"]),
        previousVersion: z.int().positive().optional(),
        previousNumber: z.string().optional().describe("Number in the last export if renumbered."),
      })
    )
    .max(100),
});
const maxDocuments = Math.max(...Object.values(exportLimits));

// Read the minimal inventory in the same transaction as the summary.
async function inventory(tx: Transaction, input: Selection) {
  const { day, inPeriod } = invoicePeriod(input);
  return tx
    .select({ id: invoice.id, number: sql<string>`${invoice.number}`, version: invoice.version })
    .from(invoice)
    .where(
      and(eq(invoice.organizationId, input.organizationId), isNotNull(invoice.number), inPeriod)
    )
    .orderBy(day, invoice.number, invoice.id)
    .limit(maxDocuments);
}

function changesSince(previous: DocumentRef[], current: DocumentRef[]) {
  const changes: z.infer<typeof comparison>["changes"] = [];
  const old = new Map(previous.map((doc) => [doc.id, doc]));
  for (const doc of current) {
    const before = old.get(doc.id);
    if (!before) changes.push({ ...doc, kind: "added" });
    else if (before.version !== doc.version)
      changes.push({
        ...doc,
        kind: "revised",
        previousVersion: before.version,
        ...(before.number !== doc.number ? { previousNumber: before.number } : {}),
      });
    old.delete(doc.id);
  }
  for (const doc of old.values()) changes.push({ ...doc, kind: "moved" });
  return changes;
}

export const previewAccountingExport = defineOperation({
  name: "preview_accounting_export",
  description:
    "Summarize an export and compare document revisions for the same dates and date basis. Only a complete, unfiltered file export in the app updates the comparison. API downloads and previews leave it unchanged. Periods of up to 5000 issued documents are compared. Page through comparison.changes with offset, snapshot and comparison.exportedAt as exportedAt.",
  permission: "invoice:read",
  kind: "read",
  input: invoiceExportInput.safeExtend({
    offset: invoiceExportInput.shape.offset.describe("Changes to skip in the comparison."),
    limit: invoiceExportInput.shape.limit.describe("Maximum changes in this comparison page."),
    exportedAt: comparison.shape.exportedAt
      .optional()
      .describe(
        "Pass the first comparison's exportedAt on later pages to reject a changed baseline."
      ),
  }),
  output: invoiceExport
    .omit({ items: true })
    .extend({ format: exportFormat, comparison: comparison.nullable() }),
  async run(context, { exportedAt, ...input }) {
    const { tx } = context;
    const { organizationId, from, to, dateBy } = input;
    const { total, grossHalere, snapshot } = await exportInvoices.run(context, {
      ...input,
      offset: 0,
      limit: 1,
    });
    const [preference] = await tx
      .select({ format: accountingSettings.format })
      .from(accountingSettings)
      .where(eq(accountingSettings.organizationId, organizationId));
    const format = preference?.format ?? "bundle";
    const summary = { total, grossHalere, snapshot, format };
    if (isFullExport(input) && total <= maxDocuments) {
      const [last] = await tx
        .select()
        .from(accountingExport)
        .where(
          and(
            eq(accountingExport.organizationId, organizationId),
            eq(accountingExport.from, from),
            eq(accountingExport.to, to),
            eq(accountingExport.dateBy, dateBy)
          )
        );
      if (last) {
        const baseline = last.exportedAt.toISOString();
        if (exportedAt && exportedAt !== baseline) throw new OperationError("conflict");
        const changes = changesSince(last.documents, await inventory(tx, input));
        return {
          ...summary,
          comparison: {
            exportedAt: baseline,
            total: changes.length,
            changes: changes.slice(input.offset, input.offset + input.limit),
          },
        };
      }
    }
    if (exportedAt) throw new OperationError("conflict");
    return { ...summary, comparison: null };
  },
});

// Only UI sessions have business:read. An integration may download the same
// file without acknowledging revisions on behalf of the team.
// Reauthorize and revalidate the rendered snapshot before advancing the baseline.
export const recordAccountingExport = defineOperation({
  name: "record_accounting_export",
  description: "Record the last complete in-app export's document revisions for this period.",
  permission: "invoice:read",
  additionalPermissions: ["business:read"],
  kind: "write",
  input: invoiceExportInput,
  output: z.object({ total: z.int() }),
  async run(context, input) {
    if (!isFullExport(input) || !input.snapshot) throw new OperationError("invalid_input");
    const { tx } = context;
    const { organizationId, from, to, dateBy } = input;
    const { total } = await exportInvoices.run(context, { ...input, offset: 0, limit: 1 });
    if (!total || total > maxDocuments) throw new OperationError("invalid_input");
    const documents = await inventory(tx, input);
    const state = { documents, exportedAt: new Date() };
    await tx
      .insert(accountingExport)
      .values({ organizationId, from, to, dateBy, ...state })
      .onConflictDoUpdate({
        target: [
          accountingExport.organizationId,
          accountingExport.from,
          accountingExport.to,
          accountingExport.dateBy,
        ],
        set: state,
      });
    return { total };
  },
});
