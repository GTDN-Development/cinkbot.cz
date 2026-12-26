import { and, count, eq, gt, inArray, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import { invoice, invoiceTag as tag, invoiceTagLink as link } from "@cinkbot/db";
import {
  invoiceTag,
  invoiceTagKey,
  invoiceTagLimit,
  invoiceTagName,
  invoiceTagsInput,
  type InvoiceTag,
} from "./invoice.ts";
import { businessInput, defineOperation, OperationError, type Transaction } from "./operations.ts";

export function invoiceTagFilter(tx: Transaction, organizationId: string, name?: string) {
  if (!name) return undefined;
  return inArray(
    invoice.id,
    tx
      .select({ id: link.invoiceId })
      .from(link)
      .where(and(eq(link.organizationId, organizationId), eq(link.tagKey, invoiceTagKey(name))))
  );
}

// Aggregate within each document so multiple labels never multiply invoice
// totals. Stable order also lets exports detect changes between pages.
export const assignedInvoiceTags = sql<InvoiceTag[]>`(
  select coalesce(jsonb_agg(jsonb_build_object('name', ${tag.name}, 'color', ${tag.color})
    order by ${tag.key}), '[]'::jsonb)
  from ${link} join ${tag}
    on ${link.organizationId} = ${tag.organizationId} and ${link.tagKey} = ${tag.key}
  where ${link.organizationId} = ${invoice.organizationId} and ${link.invoiceId} = ${invoice.id}
)`;

export const listInvoiceTags = defineOperation({
  name: "list_invoice_tags",
  description:
    "List invoice tag names and colors for this billing profile. Filter list_invoices or export_invoices by tag name.",
  permission: "invoice:read",
  kind: "read",
  input: businessInput,
  output: z.strictObject({ tags: z.array(invoiceTag) }),
  async run({ tx }, { organizationId }) {
    const tags = await tx
      .select({ name: tag.name, color: tag.color })
      .from(tag)
      .where(eq(tag.organizationId, organizationId))
      .orderBy(tag.key);
    return { tags };
  },
});

export function removeUnusedInvoiceTags(tx: Transaction, organizationId: string) {
  return tx.delete(tag).where(
    and(
      eq(tag.organizationId, organizationId),
      notExists(
        tx
          .select({ key: link.tagKey })
          .from(link)
          .where(and(eq(link.organizationId, organizationId), eq(link.tagKey, tag.key)))
      )
    )
  );
}

// Call inside a profile write transaction. Only deltas are applied, so a retry
// cannot duplicate a label or overwrite unrelated concurrent changes.
export async function changeInvoiceTags(
  tx: Transaction,
  organizationId: string,
  ids: string[],
  add: z.output<typeof invoiceTagsInput>,
  remove: string[] = []
) {
  if (!add.length && !remove.length) return 0;
  const rows = await tx
    .select({ id: invoice.id })
    .from(invoice)
    .where(and(eq(invoice.organizationId, organizationId), inArray(invoice.id, ids)));
  if (rows.length !== ids.length) throw new OperationError("not_found");
  const changed = new Set<string>();
  if (remove.length) {
    const removed = await tx
      .delete(link)
      .where(
        and(
          eq(link.organizationId, organizationId),
          inArray(link.invoiceId, ids),
          inArray(link.tagKey, remove.map(invoiceTagKey))
        )
      )
      .returning({ id: link.invoiceId });
    for (const { id } of removed) changed.add(id);
    if (removed.length) await removeUnusedInvoiceTags(tx, organizationId);
  }
  if (add.length) {
    const labels = add.map(({ name, color }) => ({
      organizationId,
      key: invoiceTagKey(name),
      name,
      color: color ?? "#64748b",
    }));
    await tx.insert(tag).values(labels).onConflictDoNothing();
    const added = await tx
      .insert(link)
      .values(
        rows.flatMap(({ id }) =>
          labels.map(({ key }) => ({
            organizationId,
            invoiceId: id,
            tagKey: key,
          }))
        )
      )
      .onConflictDoNothing()
      .returning({ id: link.invoiceId });
    for (const { id } of added) changed.add(id);
    if (added.length) {
      const [over] = await tx
        .select({ id: link.invoiceId })
        .from(link)
        .where(and(eq(link.organizationId, organizationId), inArray(link.invoiceId, ids)))
        .groupBy(link.invoiceId)
        .having(gt(count(), invoiceTagLimit))
        .limit(1);
      if (over) throw new OperationError("invalid_input", [{ field: "add", code: "too_big" }]);
    }
  }
  return changed.size;
}

export const updateInvoiceTags = defineOperation({
  name: "update_invoice_tags",
  description:
    "Add or remove tags on up to 100 drafts or issued documents together. Reuses existing tags by name. Maximum 20 tags per invoice. Does not change the document revision or send email.",
  permission: "invoice:write",
  kind: "write",
  input: businessInput
    .extend({
      ids: z
        .array(z.uuid().toLowerCase())
        .min(1)
        .max(100)
        .refine((ids) => new Set(ids).size === ids.length),
      add: invoiceTagsInput.default([]),
      remove: z.array(invoiceTagName).max(invoiceTagLimit).default([]),
    })
    .refine(({ add, remove }) => {
      const keys = [...add.map(({ name }) => invoiceTagKey(name)), ...remove.map(invoiceTagKey)];
      return keys.length > 0 && keys.length === new Set(keys).size;
    }),
  output: z.strictObject({ updated: z.int().nonnegative() }),
  async run({ tx }, { organizationId, ids, add, remove }) {
    return { updated: await changeInvoiceTags(tx, organizationId, ids, add, remove) };
  },
});
