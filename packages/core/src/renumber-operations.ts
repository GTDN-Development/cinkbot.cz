import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { invoice, invoiceChange } from "@cinkbot/db";
import {
  renumberSelection,
  renumberPreview,
  renumberConfirmation,
  type RenumberPreview,
} from "./invoice.ts";
import { numberingReceipt, searchText, toRecord } from "./invoice-operations.ts";
import { previousSymbolOwners } from "./invoice-payment-operations.ts";
import { defineOperation, OperationError, type Transaction } from "./operations.ts";

type Selection = z.output<typeof renumberSelection>;
type Item = RenumberPreview["items"][number];

async function review(tx: Transaction, { organizationId, changes }: Selection) {
  const ids = changes.map((change) => change.id);
  const profile = eq(invoice.organizationId, organizationId);
  const rows = await tx
    .select()
    .from(invoice)
    .where(and(profile, inArray(invoice.id, ids), isNotNull(invoice.number)));
  if (rows.length !== ids.length) throw new OperationError("not_found");
  const byId = new Map(rows.map((row) => [row.id, row]));
  const items = changes.map(({ id, number, variableSymbol }): Item => {
    const row = byId.get(id)!;
    const saved = toRecord(row);
    const newNumber = number ?? saved.number!;
    const newVariableSymbol = variableSymbol === undefined ? saved.variableSymbol : variableSymbol;
    return {
      id,
      version: row.version,
      lockVersion: row.lockVersion,
      number: saved.number!,
      variableSymbol: saved.variableSymbol,
      newNumber,
      newVariableSymbol,
      issueDate: saved.issueDate,
      customer: saved.customer!.fields.name,
      duplicateSymbol: false,
      excluded: row.creditOfId
        ? "credit"
        : row.creditVersion
          ? "credited"
          : row.lockedAt
            ? "locked"
            : newNumber === row.number && newVariableSymbol === row.variableSymbol
              ? "unchanged"
              : null,
    };
  });

  // Compare final numbers so swaps and cycles are valid. For variable symbols
  // consider both the proposed values and already-issued payment instructions.
  const outside = and(profile, notInArray(invoice.id, ids), isNotNull(invoice.number));
  const taken = await tx
    .select({ number: invoice.number })
    .from(invoice)
    .where(
      and(
        outside,
        inArray(
          invoice.number,
          items.map((item) => item.newNumber)
        )
      )
    );
  const symbols = items.flatMap((item) => (item.newVariableSymbol ? [item.newVariableSymbol] : []));
  const previous = await previousSymbolOwners(tx, organizationId, symbols);
  const used = symbols.length
    ? await tx
        .selectDistinct({ symbol: invoice.variableSymbol })
        .from(invoice)
        .where(and(outside, isNull(invoice.creditOfId), inArray(invoice.variableSymbol, symbols)))
    : [];
  for (const item of items) {
    if (
      !item.excluded &&
      (taken.some((row) => row.number === item.newNumber) ||
        items.some((other) => other.id !== item.id && other.newNumber === item.newNumber))
    )
      item.excluded = "duplicate";
    item.duplicateSymbol =
      !!item.newVariableSymbol &&
      (used.some((row) => row.symbol === item.newVariableSymbol) ||
        previous.some((row) => row.id !== item.id && row.symbol === item.newVariableSymbol) ||
        items.some(
          (other) =>
            other.id !== item.id &&
            (other.newVariableSymbol === item.newVariableSymbol ||
              other.variableSymbol === item.newVariableSymbol)
        ));
  }

  const allowed =
    items.some((item) => !item.excluded) &&
    items.every((item) => !item.excluded || item.excluded === "unchanged");
  const approval = allowed
    ? createHash("sha256")
        .update(JSON.stringify([organizationId, items]))
        .digest("hex")
    : null;
  return { preview: { items, approval }, byId };
}

export const previewInvoiceRenumbering = defineOperation({
  name: "preview_invoice_renumbering",
  description:
    "Preview up to 50 issued invoice number and/or variable symbol repairs. Use exact Cinkbot invoice IDs. Review old and new values and duplicate symbols before apply_invoice_renumbering. A null approval means there is a blocking conflict or nothing to change.",
  permission: "invoice:read",
  kind: "read",
  input: renumberSelection,
  output: renumberPreview,
  async run({ tx }, input) {
    return (await review(tx, input)).preview;
  },
});

export const applyInvoiceRenumbering = defineOperation({
  name: "apply_invoice_renumbering",
  description:
    "Apply the reviewed changes from preview_invoice_renumbering atomically. Repeat the same changes in the same order with the returned approval. Preserves IDs, payments, source links and previous versions. Does not email. After a conflict check current invoices and preview again.",
  permission: "invoice:corrections:write",
  additionalPermissions: ["invoice:read"],
  kind: "write",
  input: renumberConfirmation,
  output: z.strictObject({ updated: z.int().positive() }),
  async run(context, input) {
    const { tx, actor } = context;
    // execute() holds the profile write lock. Rebuild the preview under that
    // lock, including the versions, locks, linked credits and collisions.
    const { organizationId } = input;
    const { preview, byId } = await review(tx, input);
    if (preview.approval !== input.approval) throw new OperationError("conflict");
    const writes = preview.items.filter((item) => !item.excluded);
    const moving = writes.filter((item) => item.number !== item.newNumber).map((item) => item.id);
    const profile = eq(invoice.organizationId, organizationId);
    if (moving.length) {
      // The unique number index is immediate. Free just the moving numbers
      // inside this transaction, never exposing temporary values to readers.
      await tx
        .update(invoice)
        .set({
          number: sql`concat(${"~" + randomUUID() + "/"}::text, ${invoice.id})`,
          numberCorrected: true,
        })
        .where(and(profile, inArray(invoice.id, moving)));
    }
    const now = new Date();
    const receipts = [];
    for (const {
      id,
      version,
      lockVersion,
      newNumber: number,
      newVariableSymbol: variableSymbol,
    } of writes) {
      const before = toRecord(byId.get(id)!);
      const [saved] = await tx
        .update(invoice)
        .set({
          number,
          variableSymbol,
          version: version + 1,
          updatedAt: now,
          searchText: searchText(before, number, variableSymbol, before.totals.grossHalere),
        })
        .where(
          and(
            profile,
            eq(invoice.id, id),
            eq(invoice.version, version),
            eq(invoice.lockVersion, lockVersion),
            isNull(invoice.lockedAt),
            isNull(invoice.creditOfId),
            eq(invoice.creditVersion, 0)
          )
        )
        .returning({ id: invoice.id });
      if (!saved) throw new OperationError("conflict");
      receipts.push({
        organizationId,
        invoiceId: id,
        version: version + 1,
        type: "corrected" as const,
        previousInvoice: before,
        requestId: randomUUID(),
        requestHash: numberingReceipt(before, { number, variableSymbol }),
        at: now,
        userId: actor.userId,
        surface: actor.surface ?? "ui",
      });
    }
    await tx.insert(invoiceChange).values(receipts);
    context.auditRecordIds = writes.map(({ id }) => id);
    return { updated: writes.length };
  },
});
