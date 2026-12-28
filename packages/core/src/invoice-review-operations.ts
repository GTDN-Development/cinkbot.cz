import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { invoice, invoiceInternalNote as note, invoiceLockEvent, user } from "@cinkbot/db";
import { businessInput, defineOperation, OperationError, type Transaction } from "./operations.ts";

const key = businessInput.extend({
  id: z.uuid().toLowerCase().describe("ID of an issued document."),
});
const counter = z.int().nonnegative().max(2147483647);
const revision = counter.positive();
const noteText = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .regex(/^[^\0]*$/);

function document({ organizationId, id }: z.output<typeof key>) {
  return and(eq(invoice.organizationId, organizationId), eq(invoice.id, id));
}

async function issued(tx: Transaction, input: z.output<typeof key>) {
  const [row] = await tx
    .select({
      version: invoice.version,
      number: invoice.number,
      lockVersion: invoice.lockVersion,
      lockedAt: invoice.lockedAt,
    })
    .from(invoice)
    .where(document(input));
  if (!row) throw new OperationError("not_found");
  if (!row.number) throw new OperationError("conflict");
  return row;
}

// execute() holds the same profile write lock as corrections and issuance. Check both
// counters so a stale unlock cannot release a newer lock on the same revision.
export const setInvoiceLock = defineOperation({
  name: "set_invoice_lock",
  description:
    "Lock an issued invoice against corrections or remove a manual lock. Payments and notes remain available. Linked credit restrictions still apply. Read the invoice first.",
  permission: "invoice:locks:write",
  kind: "write",
  input: key.extend({
    version: revision.describe("Current invoice revision."),
    lockVersion: counter.describe("Current lockVersion from read_invoice."),
    locked: z.boolean().describe("True to lock, false to unlock."),
    requestId: z.uuid().describe("Reuse only when retrying the same change."),
  }),
  output: z.strictObject({
    id: z.uuid(),
    lockVersion: revision,
    lockedAt: z.iso.datetime().nullable(),
  }),
  async run(context, input) {
    const { tx, actor } = context;
    const { organizationId, id, locked, lockVersion, version, requestId } = input;
    const current = await issued(tx, input);
    const [existing] = await tx
      .select()
      .from(invoiceLockEvent)
      .where(
        and(
          eq(invoiceLockEvent.organizationId, organizationId),
          eq(invoiceLockEvent.requestId, requestId)
        )
      );
    const next = lockVersion + 1;
    if (existing) {
      if (
        existing.invoiceId !== id ||
        existing.userId !== actor.userId ||
        existing.locked !== locked ||
        existing.lockVersion !== next ||
        existing.version !== version ||
        current.lockVersion !== next ||
        current.version !== version
      )
        throw new OperationError("conflict");
      return { id, lockVersion: next, lockedAt: current.lockedAt?.toISOString() ?? null };
    }
    if (
      current.version !== version ||
      current.lockVersion !== lockVersion ||
      !!current.lockedAt === locked
    )
      throw new OperationError("conflict");
    const at = new Date();
    const lockedAt = locked ? at : null;
    await tx.update(invoice).set({ lockedAt, lockVersion: next }).where(document(input));
    await tx.insert(invoiceLockEvent).values({
      organizationId,
      invoiceId: id,
      version,
      lockVersion: next,
      requestId,
      locked,
      at,
      userId: actor.userId,
      surface: actor.surface ?? "ui",
    });
    context.auditRecordIds?.push(id);
    return { id, lockVersion: next, lockedAt: lockedAt?.toISOString() ?? null };
  },
});

export const listInvoiceNotes = defineOperation({
  name: "list_invoice_notes",
  description:
    "Read internal team notes on an issued document. Never share these notes with customers.",
  permission: "invoice:notes:read",
  kind: "read",
  input: key,
  output: z.strictObject({
    items: z.array(
      z.strictObject({
        id: z.uuid(),
        text: noteText,
        version: revision,
        author: z.string(),
        own: z.boolean(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
      })
    ),
  }),
  async run({ tx, actor }, input) {
    await issued(tx, input);
    const rows = await tx
      .select({ note, name: user.name })
      .from(note)
      .leftJoin(user, eq(user.id, note.userId))
      .where(and(eq(note.organizationId, input.organizationId), eq(note.invoiceId, input.id)))
      .orderBy(desc(note.createdAt), desc(note.id));
    return {
      items: rows.map(({ note, name }) => ({
        id: note.id,
        text: note.text,
        version: note.version,
        author: name || "Uživatel",
        own: note.userId === actor.userId,
        createdAt: note.createdAt.toISOString(),
        updatedAt: note.updatedAt.toISOString(),
      })),
    };
  },
});

export const saveInvoiceNote = defineOperation({
  name: "save_invoice_note",
  description:
    "Add an internal note on an issued invoice or edit your own note. The team can see it. Does not change the document, send email or appear in exports.",
  permission: "invoice:notes:write",
  kind: "write",
  input: key.extend({
    noteId: z.uuid().describe("Choose a UUID for a new note. Keep it when retrying or editing."),
    version: counter.describe("Zero for a new note, otherwise the current note version."),
    text: noteText,
  }),
  output: z.strictObject({ id: z.uuid(), version: revision }),
  async run({ tx, actor }, input) {
    const { organizationId, id: invoiceId, noteId: id, text, version } = input;
    await issued(tx, input);
    const where = and(
      eq(note.organizationId, organizationId),
      eq(note.invoiceId, invoiceId),
      eq(note.id, id)
    );
    const [saved] = await tx.select().from(note).where(where);
    if (saved && saved.userId !== actor.userId) throw new OperationError("access_denied");
    // A repeat of exactly the last submission is safe, including after a lost response.
    if (saved && saved.version === version + 1 && saved.text === text)
      return { id, version: saved.version };
    if ((saved?.version ?? 0) !== version) throw new OperationError("conflict");
    if (saved?.text === text) return { id, version };
    const changes = { text, updatedAt: new Date(), version: version + 1 };
    if (saved) {
      await tx.update(note).set(changes).where(where);
    } else {
      await tx.insert(note).values({
        ...changes,
        organizationId,
        invoiceId,
        id,
        userId: actor.userId,
        createdAt: changes.updatedAt,
      });
    }
    return { id, version: changes.version };
  },
});
