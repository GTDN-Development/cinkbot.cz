import { z } from "zod";
import { businessInput, defineOperation } from "./operations.ts";
import { invoicePageLimit } from "./invoice.ts";
import { deleteInvoiceDraft } from "./invoice-operations.ts";
import { setInvoiceLock } from "./invoice-review-operations.ts";

// The selection is one page. Run the existing version checks and event writes
// inside one profile transaction, so a stale last row rolls back the whole action.
function distinct(rows: { id: string }[]) {
  return new Set(rows.map(({ id }) => id.toLowerCase())).size === rows.length;
}

const output = z.strictObject({ count: z.int().positive() });

export const deleteInvoiceDrafts = defineOperation({
  name: "delete_invoice_drafts",
  description: "Delete the selected drafts together at their reviewed revisions.",
  permission: deleteInvoiceDraft.permission,
  kind: "write",
  input: businessInput.extend({
    items: z
      .array(deleteInvoiceDraft.input.omit({ organizationId: true }))
      .min(1)
      .max(invoicePageLimit)
      .refine(distinct),
  }),
  output,
  auditRecordIds: ({ items }) => items.map(({ id }) => id.toLowerCase()),
  async run(context, { organizationId, items }) {
    for (const item of items) await deleteInvoiceDraft.run(context, { organizationId, ...item });
    return { count: items.length };
  },
});

export const setInvoiceLocks = defineOperation({
  name: "set_invoice_locks",
  description: "Change locks together at the selected invoice and lock revisions.",
  permission: setInvoiceLock.permission,
  kind: "write",
  input: businessInput.extend({
    locked: z.boolean(),
    items: z
      .array(setInvoiceLock.input.omit({ organizationId: true, locked: true }))
      .min(1)
      .max(invoicePageLimit)
      .refine(distinct),
  }),
  output,
  auditRecordIds: ({ items }) => items.map(({ id }) => id.toLowerCase()),
  async run(context, { organizationId, items, locked }) {
    for (const item of items)
      await setInvoiceLock.run(context, { organizationId, locked, ...item });
    return { count: items.length };
  },
});
