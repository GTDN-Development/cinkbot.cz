import { and, count, eq, gt, inArray, isNull, notExists, sql } from "drizzle-orm";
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
import { tagColors } from "./supplier.ts";
import { palette } from "./profile-colors.ts";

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

// Omit the nullable key for legacy and custom tags, including in exports.
const tagValue = sql<InvoiceTag>`jsonb_strip_nulls(jsonb_build_object(
  'name', ${tag.name}, 'color', ${tag.color}, 'paletteKey', ${tag.paletteKey}
))`;

// Aggregate within each document so multiple labels never multiply invoice
// totals. Stable order also lets exports detect changes between pages.
export const assignedInvoiceTags = sql<InvoiceTag[]>`(
  select coalesce(jsonb_agg(${tagValue} order by ${tag.key}), '[]'::jsonb)
  from ${link} join ${tag}
    on ${link.organizationId} = ${tag.organizationId} and ${link.tagKey} = ${tag.key}
  where ${link.organizationId} = ${invoice.organizationId} and ${link.invoiceId} = ${invoice.id}
)`;

function unusedTag(tx: Transaction, organizationId: string) {
  return notExists(
    tx
      .select({ key: link.tagKey })
      .from(link)
      .where(and(eq(link.organizationId, organizationId), eq(link.tagKey, tag.key)))
  );
}

export const listInvoiceTags = defineOperation({
  name: "list_invoice_tags",
  description:
    "List all tag names and colors for this profile, including unused tags. Filter list_invoices or export_invoices by tag name.",
  permission: "invoice:read",
  kind: "read",
  input: businessInput,
  output: z.strictObject({
    tags: z.array(invoiceTag),
    unused: z
      .array(invoiceTagName)
      .describe("Names of tags assigned to no drafts or issued documents."),
  }),
  async run({ tx }, { organizationId }) {
    const rows = await tx
      .select({ value: tagValue, unused: unusedTag(tx, organizationId) })
      .from(tag)
      .where(eq(tag.organizationId, organizationId))
      .orderBy(tag.key);
    return {
      tags: rows.map((row) => row.value),
      unused: rows.filter((row) => row.unused).map((row) => row.value.name),
    };
  },
});

// The executor serializes profile writes. Check the exact values last shown to
// the caller as well as the normalized key, including case-only name changes.
function reviewedTag(organizationId: string, previous: InvoiceTag) {
  return and(
    eq(tag.organizationId, organizationId),
    eq(tag.key, invoiceTagKey(previous.name)),
    eq(tag.name, previous.name),
    eq(tag.color, previous.color),
    previous.paletteKey ? eq(tag.paletteKey, previous.paletteKey) : isNull(tag.paletteKey)
  );
}

async function reviewedKey(tx: Transaction, organizationId: string, previous: InvoiceTag) {
  const [current] = await tx
    .select({ key: tag.key })
    .from(tag)
    .where(reviewedTag(organizationId, previous));
  if (!current) throw new OperationError("conflict");
  return current.key;
}

export const saveInvoiceTag = defineOperation({
  name: "save_invoice_tag",
  description:
    "Create a reusable profile tag without assigning it, or rename/recolor it on every invoice and draft by supplying previous from list_invoice_tags. Names must be unique ignoring case. Never merges tags or changes invoice revisions.",
  permission: "invoice:write",
  additionalPermissions: ["invoice:read"],
  kind: "write",
  input: businessInput.extend({
    tag: invoiceTag,
    previous: invoiceTag
      .optional()
      .describe("Exact previous tag including paletteKey if present. Omit only when creating."),
  }),
  output: invoiceTag,
  async run({ tx }, { organizationId, tag: next, previous }) {
    const key = invoiceTagKey(next.name);
    if (previous && (await reviewedKey(tx, organizationId, previous)) === key) {
      await tx
        .update(tag)
        .set({ ...next, paletteKey: next.paletteKey ?? null })
        .where(reviewedTag(organizationId, previous));
      return next;
    }

    // The link FK cascades on delete, not on update. Create the destination
    // first, move the links and only then retire the old key in this transaction.
    const [created] = await tx
      .insert(tag)
      .values({ organizationId, key, ...next })
      .onConflictDoNothing()
      .returning({ key: tag.key });
    if (!created) throw new OperationError("duplicate");
    if (previous) {
      await tx
        .update(link)
        .set({ tagKey: key })
        .where(
          and(
            eq(link.organizationId, organizationId),
            eq(link.tagKey, invoiceTagKey(previous.name))
          )
        );
      await tx.delete(tag).where(reviewedTag(organizationId, previous));
    }
    return next;
  },
});

export const deleteInvoiceTag = defineOperation({
  name: "delete_invoice_tag",
  description:
    "Remove one unused tag from this profile. Use the exact tag from list_invoice_tags, including paletteKey if present. Fails if the tag changed or is still assigned to any invoice or draft.",
  permission: "invoice:write",
  additionalPermissions: ["invoice:read"],
  kind: "write",
  input: businessInput.extend({ tag: invoiceTag }),
  output: z.strictObject({ deleted: z.literal(true) }),
  async run({ tx }, { organizationId, tag: previous }) {
    const [removed] = await tx
      .delete(tag)
      .where(and(reviewedTag(organizationId, previous), unusedTag(tx, organizationId)))
      .returning({ key: tag.key });
    if (!removed) throw new OperationError("conflict");
    return { deleted: true as const };
  },
});

// Call inside a profile write transaction. Only deltas are applied, so a retry
// cannot duplicate a label or overwrite unrelated concurrent changes.
export async function changeInvoiceTags(
  tx: Transaction,
  organizationId: string,
  ids: string[],
  add: z.output<typeof invoiceTagsInput>,
  remove: string[] = []
) {
  if (!add.length && !remove.length) return [];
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
  }
  if (add.length) {
    const labels = add.map(({ name, color, paletteKey }) => ({
      organizationId,
      key: invoiceTagKey(name),
      name,
      color: color ?? (paletteKey ? palette[paletteKey] : tagColors.slate),
      paletteKey,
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
  return [...changed];
}

export const updateInvoiceTags = defineOperation({
  name: "update_invoice_tags",
  description:
    "Add or remove tags on up to 100 drafts or issued documents together. Reuses existing tags by name. Unassigned tags remain available in the profile. Maximum 20 tags per invoice. Does not change the document revision or send email.",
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
  async run(context, { organizationId, ids, add, remove }) {
    context.auditRecordIds = await changeInvoiceTags(context.tx, organizationId, ids, add, remove);
    return { updated: context.auditRecordIds.length };
  },
});

// The UI distinguishes an explicit create from picking an existing label.
// Check under the same profile lock so an old picker never recreates a renamed
// tag or assigns a different color. Agent imports still upsert by name.
export const assignInvoiceTag = defineOperation({
  name: "assign_invoice_tag",
  description: "Assign, remove or create the exact tag selected in the invoice picker.",
  permission: "invoice:write",
  additionalPermissions: ["invoice:read"],
  kind: "write",
  input: businessInput.extend({
    ids: updateInvoiceTags.input.shape.ids,
    tag: invoiceTag,
    action: z.enum(["add", "remove", "create"]),
  }),
  output: updateInvoiceTags.output,
  async run(context, { organizationId, ids, tag, action }) {
    if (action === "create") await saveInvoiceTag.run(context, { organizationId, tag });
    else await reviewedKey(context.tx, organizationId, tag);
    context.auditRecordIds = await changeInvoiceTags(
      context.tx,
      organizationId,
      ids,
      action === "remove" ? [] : [tag],
      action === "remove" ? [tag.name] : []
    );
    return { updated: context.auditRecordIds.length };
  },
});
