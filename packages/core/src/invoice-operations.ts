import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  and,
  between,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  notExists,
  or,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { z } from "zod";
import {
  catalogItem,
  customer,
  invoice,
  invoiceChange,
  invoiceDelivery,
  invoiceLockEvent,
  invoiceTagLink,
  organization,
  recurringInvoice,
  supplierSettings,
  user,
} from "@cinkbot/db";
import {
  calculateDraftTotals,
  creditNoteInput,
  creditTitle,
  copyCatalogItem,
  copyCustomer,
  copySupplier,
  hasNegativeLines,
  invoiceBankAccounts,
  invoiceChanges,
  invoiceCorrection,
  invoiceDetail,
  invoiceExport,
  invoiceExportInput,
  invoiceInput,
  invoiceIssues,
  invoiceList,
  invoiceListInput,
  type InvoiceList,
  invoicePreviewInput,
  invoiceRecord,
  invoiceSettlement,
  invoiceSources,
  invoiceSourcesInput,
  invoiceWrite,
  type CreditNoteInput,
  type Invoice,
  type InvoiceInput,
} from "./invoice.ts";
import {
  businessInput,
  defineOperation,
  OperationError,
  type Actor,
  type Transaction,
} from "./operations.ts";
import { groupVatMarker } from "./directory.ts";
import { billingCorrection, invoiceImport, invoiceImportPreview } from "./invoice-import.ts";
import { paymentTotals, settlement } from "./invoice-payment-operations.ts";
import {
  assignedInvoiceTags,
  changeInvoiceTags,
  invoiceTagFilter,
} from "./invoice-tag-operations.ts";
import { creditContents, creditDetails } from "./invoice-credit-operations.ts";
import { formatInvoiceNumber, formatVariableSymbol } from "./supplier.ts";
import { pragueToday, supplierForYear } from "./supplier-operations.ts";
import { foldInvoice, invoiceSearch } from "./search-queries.ts";

const recordKey = businessInput.extend({ id: z.uuid() });
type Key = z.output<typeof recordKey>;
type Context = {
  tx: Transaction;
  actor: Actor | { userId: string; surface: "scheduler" };
  business: { id: string; name: string };
};

function key({ organizationId, id }: Key) {
  return and(eq(invoice.organizationId, organizationId), eq(invoice.id, id));
}

// Only return public invoice values. Search tokens and sequence internals stay in the database.
export function toRecord(row: typeof invoice.$inferSelect) {
  const {
    customerId: _,
    recurringId: _recurringId,
    recurringDate: _recurringDate,
    currency: _currency,
    seriesYear: _seriesYear,
    numberCorrected: _numberCorrected,
    sequence,
    importSource,
    importId,
    searchText: _search,
    creditOfId: _original,
    creditVersion: _creditVersion,
    creditedHalere: _credited,
    lockedAt: _lockedAt,
    lockVersion: _lockVersion,
    credit,
    netHalere,
    vatHalere,
    grossHalere,
    ...fields
  } = row;
  return invoiceRecord.parse({
    ...fields,
    ...(credit ? { credit } : {}),
    ...(importSource && importId
      ? {
          importedFrom: {
            source: importSource,
            externalId: importId,
            numbering: sequence === null ? "original" : "automatic",
          },
        }
      : {}),
    // Older issued documents keep their original, unversioned rendering.
    appearance: row.appearance ?? undefined,
    status: row.number === null ? "draft" : "issued",
    issueDate: row.issueDate ?? "",
    dueDate: row.dueDate ?? "",
    taxDate: row.taxDate ?? "",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    issuedAt: row.issuedAt?.toISOString() ?? null,
    totals: { netHalere, vatHalere, grossHalere },
  });
}

export function searchText(
  input: InvoiceInput,
  number: string | null,
  symbol: string | null,
  grossHalere: number
) {
  const digits = String(Math.abs(grossHalere)).padStart(3, "0");
  const price = digits.slice(0, -2) + "." + digits.slice(-2);
  return foldInvoice(
    [
      number,
      symbol,
      input.customer?.fields.name,
      input.customer?.fields.ico,
      input.orderNumber,
      ...input.items.map((item) => item.name),
      price,
      price.replace(".", ","),
      price.replace(/\B(?=(\d{3})+\.)/g, " ").replace(".", ","),
    ].join(" ")
  );
}

// Keep addresses and message bodies behind the email-history permission.
// A newer invoice delivery resolves its warning independently of reminders.
function mailSummary(tx: Transaction) {
  type Summary = Pick<
    InvoiceList["items"][number],
    "reminderCount" | "lastReminderAt" | "emailProblem"
  >;
  type Attempt = Pick<typeof invoiceDelivery.$inferSelect, "kind" | "status"> & {
    count: number;
    last: string | null;
  };
  const mail = invoiceDelivery;
  const group = sql`partition by ${mail.kind}`;
  const latest = tx
    .selectDistinctOn([mail.kind], {
      deliveryId: mail.id,
      createdAt: mail.createdAt,
      kind: mail.kind,
      status: mail.status,
      count: sql`count(${mail.sentAt}) filter (where ${mail.status} = 'sent') over (${group})`.as(
        "count"
      ),
      last: sql`max(${mail.sentAt}) filter (where ${mail.status} = 'sent') over (${group})`.as(
        "last"
      ),
    })
    .from(mail)
    .where(
      and(
        isNotNull(invoice.number),
        eq(mail.organizationId, invoice.organizationId),
        eq(mail.invoiceId, invoice.id)
      )
    )
    .orderBy(mail.kind, desc(mail.createdAt), desc(mail.id))
    .as("latest");
  // At most two attempts per visible invoice. A newer failure wins over an older warning.
  return sql`(
    select coalesce(jsonb_agg(latest order by ${latest.createdAt}, ${latest.deliveryId}), '[]'::jsonb)
    from ${latest}
  )`.mapWith((attempts: Attempt[]) => {
    const summary: Summary = { reminderCount: 0, lastReminderAt: null };
    for (const { kind, status, count, last } of attempts) {
      if (kind === "reminder") {
        summary.reminderCount = count;
        summary.lastReminderAt = last ? new Date(last).toISOString() : null;
      }
      if (status === "failed" || status === "bounced" || status === "unknown")
        summary.emailProblem = { kind, status };
    }
    return summary;
  });
}

function invoiceSelection(tx: Transaction, input: z.output<typeof invoiceListInput>) {
  const { where, order } = invoiceSearch(input);
  const matches = and(
    where,
    invoiceTagFilter(tx, input.organizationId, input.tag),
    input.source ? eq(invoice.importSource, input.source) : undefined,
    input.externalId ? eq(invoice.importId, input.externalId) : undefined,
    input.customerId ? eq(invoice.customerId, input.customerId) : undefined
  );
  const issued = isNotNull(invoice.number);
  const draft = isNull(invoice.number);
  const { source, fields: totals } = paymentTotals(tx, input.organizationId);
  const due = sql`${invoice.grossHalere} - ${invoice.creditedHalere}`;
  const unpaid = and(issued, sql`${due} > ${totals.paidHalere}`);
  const paid = and(
    issued,
    isNull(invoice.creditOfId),
    sql`${due} <= ${totals.paidHalere} and (${invoice.creditedHalere} = 0 or ${totals.paidHalere} > 0)`
  );
  const overdue = and(unpaid, lt(invoice.dueDate, pragueToday()));
  const filter = { all: undefined, issued, draft, overdue, unpaid, paid }[input.status];
  return { matches, order, source, totals, due, issued, draft, overdue, unpaid, paid, filter };
}

// Fold Czech accents like the search index does, without a database extension.
function sortText(value: SQLWrapper) {
  return sql`lower(regexp_replace(normalize(${value}, NFD) collate "C", '[\u0300-\u036f]', '', 'g'))`;
}

function invoiceListOrder(
  { sort, direction }: z.output<typeof invoiceListInput>,
  { order, issued, draft, due, totals, overdue }: ReturnType<typeof invoiceSelection>
) {
  if (!sort) return order;
  const payer = sql`${invoice.supplier} #>> '{fields,vatStatus}' = 'payer'`;
  const paid = totals.paidHalere;
  const link = invoiceTagLink;
  const keys: Record<typeof sort, SQLWrapper[]> = {
    // Imported numbers can mix prefixes and unpadded sequences, e.g. FB2 and FB10.
    number: [
      sortText(sql`regexp_replace(${invoice.number}, '[0-9]+$', '')`),
      sql`coalesce(substring(${invoice.number} from '[0-9]+$')::numeric, -1)`,
    ],
    symbol: [sql`substring(${invoice.variableSymbol} from '^[0-9]+$')::numeric`],
    customer: [sortText(sql`nullif(${invoice.customer} #>> '{fields,name}', '')`)],
    description: [sortText(sql`nullif(${invoice.items} #>> '{0,name}', '')`)],
    // Same-day corrections must not promote an older invoice above a later issue.
    issueDate: [sql`case when ${issued} then ${invoice.issueDate} end`, invoice.issuedAt],
    dueDate: [
      sql`case when ${issued} and ${invoice.creditOfId} is null then ${invoice.dueDate} end`,
    ],
    amount: [invoice.grossHalere],
    // Match the visible badges. Overdue takes precedence over partial payment.
    status: [
      sql`case
      when ${draft} then 10
      when ${invoice.creditOfId} is not null then case when ${payer} then 8 else 9 end
      when ${overdue} then 0
      when ${due} > ${paid} then case when ${paid} = 0 then 1 else 2 end
      when ${due} < ${paid} then case when ${invoice.creditedHalere} > 0 then 3 else 4 end
      when ${invoice.creditedHalere} = 0 or ${paid} > 0 then 5
      when ${payer} then 6 else 7 end`,
    ],
    saved: [invoice.updatedAt],
    itemCount: [sql`jsonb_array_length(${invoice.items})`],
    // Compare all tag names in display order. No assignments yield SQL NULL.
    tags: [
      sql`(select array_agg(${sortText(link.tagKey)} order by ${link.tagKey})
      from ${link} where ${link.organizationId} = ${invoice.organizationId}
        and ${link.invoiceId} = ${invoice.id})`,
    ],
  };
  const by = keys[sort].map((key) =>
    direction === "asc" ? sql`${key} asc nulls last` : sql`${key} desc nulls last`
  );
  return [...by, ...order];
}

function invoicePage(
  tx: Transaction,
  input: z.output<typeof invoiceListInput>,
  selection: ReturnType<typeof invoiceSelection>
) {
  const { matches, filter, source, totals } = selection;
  const order = invoiceListOrder(input, selection);
  const where = and(matches, filter);
  const fields = { row: invoice, tags: assignedInvoiceTags, summary: mailSummary(tx) };
  // Only payment filters and status ordering need the full payment aggregate to select a page.
  if (input.sort === "status" || ["paid", "unpaid", "overdue"].includes(input.status)) {
    return tx
      .select({ ...fields, totals })
      .from(invoice)
      .leftJoin(source, eq(invoice.id, source.invoiceId))
      .where(where)
      .orderBy(...order)
      .limit(input.limit)
      .offset(input.offset);
  }

  // Sort just the IDs, then fetch the snapshots and indexed payment history
  // for this page. Reapply the same order because joins do not preserve it.
  const page = tx
    .select({ id: invoice.id })
    .from(invoice)
    .where(where)
    .orderBy(...order)
    .limit(input.limit)
    .offset(input.offset)
    .as("page");
  const payments = paymentTotals(tx, input.organizationId, invoice.id);
  return tx
    .select({ ...fields, totals: payments.fields })
    .from(invoice)
    .innerJoin(page, and(eq(invoice.id, page.id), eq(invoice.organizationId, input.organizationId)))
    .leftJoinLateral(payments.source, sql`true`)
    .orderBy(...order);
}

export const listInvoices = defineOperation({
  name: "list_invoices",
  description:
    "Search invoices and drafts, optionally by tag. Use source and externalId to find a prior import before retrying. Reconcile all matching issued documents across pages with issuedSummary.",
  permission: "invoice:read",
  kind: "read",
  input: invoiceListInput,
  output: invoiceList,
  async run({ tx }, input) {
    const selection = invoiceSelection(tx, input);
    const { matches, source, totals, due, issued, draft, overdue, unpaid, paid, filter } =
      selection;
    // Unlike the status badges, reconciliation follows the active filter. A
    // credit contributes its own negative gross, but only the original carries a balance.
    const selected = and(issued, filter);
    const originals = and(selected, isNull(invoice.creditOfId));
    const remaining = sql`greatest(0, ${due} - ${totals.paidHalere})`;
    const selectedOverdue = and(originals, overdue);
    const [counts] = await tx
      .select({
        total: sql`count(*) filter (where ${filter ?? sql`true`})`.mapWith(Number),
        issuedCount: sql`count(*) filter (where ${issued})`.mapWith(Number),
        draftCount: sql`count(*) filter (where ${draft})`.mapWith(Number),
        paidCount: sql`count(*) filter (where ${paid})`.mapWith(Number),
        unpaidCount: sql`count(*) filter (where ${unpaid})`.mapWith(Number),
        overdueCount: sql`count(*) filter (where ${overdue})`.mapWith(Number),
        issuedSummary: {
          count: sql`count(*) filter (where ${selected})`.mapWith(Number),
          paymentCount:
            sql`coalesce(sum(${source.paymentCount}) filter (where ${originals}), 0)`.mapWith(
              Number
            ),
          refundCount:
            sql`coalesce(sum(${source.refundCount}) filter (where ${originals}), 0)`.mapWith(
              Number
            ),
          grossHalere: sql<string>`coalesce(sum(${invoice.grossHalere}) filter (where ${selected}), 0)::text`,
          paidHalere: sql<string>`coalesce(sum(${totals.paidHalere}) filter (where ${originals}), 0)::text`,
          unpaidCount: sql`count(*) filter (where ${and(originals, unpaid)})`.mapWith(Number),
          outstandingHalere: sql<string>`coalesce(sum(${remaining}) filter (where ${originals}), 0)::text`,
          overdueCount: sql`count(*) filter (where ${selectedOverdue})`.mapWith(Number),
          overdueHalere: sql<string>`coalesce(sum(${remaining}) filter (where ${selectedOverdue}), 0)::text`,
        },
      })
      .from(invoice)
      .leftJoin(source, eq(invoice.id, source.invoiceId))
      .where(matches);
    if (input.offset >= counts.total) return { ...counts, items: [] };
    const rows = await invoicePage(tx, input, selection);
    return {
      ...counts,
      items: rows.map(({ row, totals, tags, summary }) => ({
        ...toRecord(row),
        tags,
        lockVersion: row.lockVersion,
        ...(row.lockedAt ? { lockedAt: row.lockedAt.toISOString() } : {}),
        settlement: row.number ? settlement(row.grossHalere, totals) : null,
        ...summary,
      })),
    };
  },
});

export function invoicePeriod(
  input: Pick<z.output<typeof invoiceExportInput>, "dateBy" | "from" | "to">
) {
  // Match the date printed on the issued document. The editor can retain a
  // hidden tax date after switching the supplier to a non-payer.
  const taxDate = sql<string | null>`case when ${invoice.supplier}->'fields'->>'vatStatus' = 'payer'
      then ${invoice.taxDate} end`;
  const day =
    input.dateBy === "tax"
      ? sql<string>`coalesce(${taxDate}, ${invoice.issueDate})`
      : sql<string>`${invoice.issueDate}`;
  return { taxDate, day, inPeriod: between(day, input.from, input.to) };
}

export const exportInvoices = defineOperation({
  name: "export_invoices",
  description:
    "Export current issued revisions for an inclusive billing period, ordered by date and number. Optionally select up to 100 exact document revisions. Include current settlement summaries. For later pages, keep the same selection, filters and snapshot. Restart after a conflict.",
  permission: "invoice:read",
  kind: "read",
  input: invoiceExportInput,
  output: invoiceExport,
  async run({ tx }, input) {
    const { matches, source, totals, filter } = invoiceSelection(tx, input);
    const { limit, offset, snapshot: expected, ...selection } = input;
    const { taxDate, day, inPeriod } = invoicePeriod(input);
    // A selection is a set. Keep its snapshot stable across page requests
    // even if the client submits the same reviewed pairs in a different order.
    const selected = selection.selected?.toSorted((a, b) => a.id.localeCompare(b.id));
    const reviewed = selected
      ? or(
          ...selected.map(({ id, version }) =>
            and(eq(invoice.id, id), eq(invoice.version, version))
          )
        )
      : undefined;
    const where = and(matches, filter, inPeriod, reviewed);

    // Keep the summary constant in size even for a long period. Each matching id
    // occurs once. Corrections, payment reversals and tag changes affect its checksum.
    const [summary] = await tx
      .select({
        total: count(),
        grossHalere: sql<string>`coalesce(sum(${invoice.grossHalere}), 0)::text`,
        revisions: sql<string | null>`bit_xor(hashtextextended(
          concat_ws(':', ${invoice.id}, ${invoice.version}, ${totals.paymentVersion}, ${assignedInvoiceTags}), 0
        ))::text`,
      })
      .from(invoice)
      .leftJoin(source, eq(invoice.id, source.invoiceId))
      .where(where);
    // Count before pagination. Never silently omit a stale or inaccessible
    // document, and never identify which foreign ID failed to match.
    if (selected && summary.total !== selected.length) throw new OperationError("conflict");
    const snapshot = createHash("sha256")
      .update(JSON.stringify([{ ...selection, selected }, summary]))
      .digest("hex");
    if (expected !== undefined && expected !== snapshot) throw new OperationError("conflict");

    // Both queries see the same selection. Only the requested page needs
    // to load line items and saved billing details.
    const rows = await tx
      .select({
        row: invoice,
        totals,
        tags: assignedInvoiceTags,
        taxDate: sql<string | null>`${taxDate}::text`,
      })
      .from(invoice)
      .leftJoin(source, eq(invoice.id, source.invoiceId))
      .where(where)
      .orderBy(day, invoice.number, invoice.id)
      .limit(limit)
      .offset(offset);
    return {
      snapshot,
      total: summary.total,
      grossHalere: summary.grossHalere,
      items: rows.map(({ row, totals, tags, taxDate }) => ({
        ...toRecord({ ...row, taxDate }),
        tags,
        settlement: settlement(row.grossHalere, totals),
      })),
    };
  },
});

// Only the dedicated numbering operation can change these two fields. Record
// the exact transition in its receipt so an unrelated correction cannot
// silently substitute a different number or VS in an archived document.
export function numberingReceipt(
  before: Invoice,
  after: Pick<Invoice, "number" | "variableSymbol">
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "renumber",
        before.organizationId,
        before.id,
        before.version,
        before.number,
        before.variableSymbol,
        after.number,
        after.variableSymbol,
      ])
    )
    .digest("hex");
}

function storedRevision(
  latest: Invoice,
  version: number,
  previousInvoice: unknown,
  requestHash: string
) {
  const snapshot = invoiceRecord.safeParse(previousInvoice);
  if (
    !snapshot.success ||
    snapshot.data.version !== version ||
    snapshot.data.id !== latest.id ||
    snapshot.data.organizationId !== latest.organizationId ||
    snapshot.data.supplier.organizationId !== latest.organizationId ||
    snapshot.data.customer?.organizationId !== latest.organizationId ||
    snapshot.data.status !== "issued" ||
    !snapshot.data.number ||
    ((snapshot.data.number !== latest.number ||
      snapshot.data.variableSymbol !== latest.variableSymbol) &&
      numberingReceipt(snapshot.data, latest) !== requestHash) ||
    snapshot.data.issuedAt !== latest.issuedAt
  )
    throw new OperationError("not_found");
  return snapshot.data;
}

// Used only with an authorized operation or a previously approved delivery.
// The worker must fail if the requested revision is unavailable.
export async function getIssuedRevision(
  tx: Pick<Transaction, "select">,
  input: Key & { version?: number }
): Promise<Invoice> {
  const { invoice: selected } = await documentRevision(tx, input, "issued");
  return selected;
}

async function documentRevision(
  tx: Pick<Transaction, "select">,
  input: Key & { version?: number },
  mode: "issued" | "pdf"
) {
  const [row] = await tx.select().from(invoice).where(key(input));
  if (!row) throw new OperationError("not_found");
  if (!row.number && mode === "issued") throw new OperationError("conflict");
  if (
    input.version !== undefined &&
    (!row.number || input.version < 1 || input.version > row.version)
  )
    throw new OperationError("not_found");
  const latest = toRecord(row);
  if (input.version === undefined || input.version === latest.version)
    return { invoice: latest, latestVersion: latest.version };
  const corrections = await tx
    .select({
      version: invoiceChange.version,
      previousInvoice: invoiceChange.previousInvoice,
      requestHash: invoiceChange.requestHash,
    })
    .from(invoiceChange)
    .where(
      and(
        eq(invoiceChange.organizationId, input.organizationId),
        eq(invoiceChange.invoiceId, input.id),
        gt(invoiceChange.version, input.version),
        // The delivery worker reads outside a transaction. A correction that
        // committed after the first SELECT is newer than our starting point.
        lte(invoiceChange.version, latest.version),
        eq(invoiceChange.type, "corrected")
      )
    )
    .orderBy(desc(invoiceChange.version));
  let revision = latest;
  for (const change of corrections) {
    if (revision.version !== change.version) throw new OperationError("not_found");
    revision = storedRevision(
      revision,
      change.version - 1,
      change.previousInvoice,
      change.requestHash
    );
  }
  if (revision.version !== input.version) throw new OperationError("not_found");
  return { invoice: revision, latestVersion: latest.version };
}

type TimelineEntry = Pick<
  typeof invoiceChange.$inferSelect,
  "type" | "version" | "requestHash" | "previousInvoice" | "surface"
> & { at: string; name: string | null };

// Keep the full invoice and its payment totals on a single row even when there
// are many revisions. PostgreSQL encodes the timestamps as ISO strings in JSON.
const invoiceTimeline = sql<TimelineEntry[]>`(
  select coalesce(json_agg(json_build_object(
    'type', ${invoiceChange.type}, 'version', ${invoiceChange.version},
    'requestHash', ${invoiceChange.requestHash}, 'previousInvoice', ${invoiceChange.previousInvoice},
    'at', ${invoiceChange.at}, 'name', ${user.name}, 'surface', ${invoiceChange.surface}
  ) order by ${invoiceChange.version} desc), '[]'::json)
  from ${invoiceChange} left join ${user} on ${invoiceChange.userId} = ${user.id}
  where ${invoiceChange.organizationId} = ${invoice.organizationId}
    and ${invoiceChange.invoiceId} = ${invoice.id}
)`;

function eventActor(name: string | null, surface: string) {
  if (surface === "scheduler") return "Automaticky podle šablony";
  const channel = surface === "ui" ? "" : surface === "webmcp" ? "WebMCP" : surface.toUpperCase();
  return [name || "Uživatel", channel].filter(Boolean).join(" · ");
}

export const readInvoice = defineOperation({
  name: "read_invoice",
  description:
    "Read a draft or issued invoice with its history. Supply a version to read a specific issued revision.",
  permission: "invoice:read",
  kind: "read",
  input: recordKey.extend({ version: invoiceRecord.shape.version.optional() }),
  output: invoiceDetail,
  async run({ tx }, input) {
    const payments = paymentTotals(tx, input.organizationId, input.id);
    const [result] = await tx
      .select({
        row: invoice,
        totals: payments.fields,
        tags: assignedInvoiceTags,
        timeline: invoiceTimeline,
        source: {
          id: recurringInvoice.id,
          name: recurringInvoice.name,
          status: recurringInvoice.status,
        },
      })
      .from(invoice)
      .leftJoin(payments.source, eq(invoice.id, payments.source.invoiceId))
      .leftJoin(
        recurringInvoice,
        and(
          eq(recurringInvoice.organizationId, invoice.organizationId),
          eq(recurringInvoice.id, invoice.recurringId)
        )
      )
      .where(key(input));
    if (!result) throw new OperationError("not_found");
    const { row, totals, tags, timeline, source } = result;
    if (input.version !== undefined && (!row.number || input.version > row.version))
      throw new OperationError("not_found");
    // Work back from the latest revision. Only the requested document and a
    // field-level diff for each correction leave the operation.
    const latest = toRecord(row);
    let after = latest;
    let selected = input.version === undefined || input.version === latest.version ? latest : null;
    const events: z.output<typeof invoiceDetail>["events"] = timeline.map(
      ({ type, version, previousInvoice, requestHash, at, name, surface }) => {
        let changes: ReturnType<typeof invoiceChanges> = [];
        if (type === "corrected") {
          if (version !== after.version) throw new OperationError("not_found");
          const before = storedRevision(after, version - 1, previousInvoice, requestHash);
          changes = invoiceChanges(before, after);
          after = before;
          if (input.version === after.version) selected = after;
        }
        return {
          type,
          version,
          changes,
          at: new Date(at).toISOString(),
          actor: eventActor(name, surface),
        };
      }
    );
    if (!selected) throw new OperationError("not_found");
    if (row.lockVersion) {
      const locks = await tx
        .select({ lock: invoiceLockEvent, name: user.name })
        .from(invoiceLockEvent)
        .leftJoin(user, eq(invoiceLockEvent.userId, user.id))
        .where(
          and(
            eq(invoiceLockEvent.organizationId, input.organizationId),
            eq(invoiceLockEvent.invoiceId, input.id)
          )
        );
      for (const { lock, name } of locks) {
        events.push({
          type: lock.locked ? "locked" : "unlocked",
          version: lock.version,
          lockVersion: lock.lockVersion,
          changes: [],
          at: lock.at.toISOString(),
          actor: eventActor(name, lock.surface),
        });
      }
      // The write order is authoritative even when two actions share a timestamp.
      events.sort((a, b) => b.version - a.version || (b.lockVersion ?? 0) - (a.lockVersion ?? 0));
    }
    const current = !!selected.number && selected.version === latest.version;
    return {
      invoice: selected,
      tags,
      ...(source && row.recurringDate
        ? {
            recurring: {
              id: source.id,
              name: source.name,
              date: row.recurringDate,
              deleted: source.status === "deleted",
            },
          }
        : {}),
      latestVersion: latest.version,
      lockVersion: row.lockVersion,
      lockedAt: row.lockedAt?.toISOString() ?? null,
      events,
      settlement: current ? settlement(row.grossHalere, totals) : null,
      ...(current && !latest.credit ? await creditDetails(tx, latest, row.creditVersion) : {}),
    };
  },
});

// PDF is another representation of read_invoice. Keep its input, authorization
// and audit name, but skip payment summaries, tags, change diffs and locks.
export const readInvoiceForPdf = defineOperation({
  ...readInvoice,
  output: invoiceDetail.pick({ invoice: true, latestVersion: true }),
  run: ({ tx }, input) => documentRevision(tx, input, "pdf"),
});

// The unit is a suggestion for new manual lines, not part of the issued document.
export const prepareInvoiceEditor = defineOperation({
  name: "prepare_invoice_editor",
  description: "Get the current invoice defaults and the unit for manual lines.",
  permission: "invoice:write",
  kind: "read",
  input: businessInput,
  output: z.strictObject({ draft: invoiceInput, defaultUnit: z.string() }),
  async run({ tx, business }) {
    const issueDate = pragueToday();
    // The editor doesn't display a number. Only allocate it under the issuance lock.
    const { supplier } = await supplierForYear(tx, business, Number(issueDate.slice(0, 4)), false);
    const date = new Date(issueDate);
    date.setUTCDate(date.getUTCDate() + supplier.dueDays);
    return {
      defaultUnit: supplier.defaultUnit,
      draft: {
        organizationId: business.id,
        supplier: copySupplier(business.id, supplier),
        customer: null,
        appearance: supplier.appearance,
        issueDate,
        dueDate: date.toISOString().slice(0, 10),
        taxDate: supplier.vatStatus === "payer" ? issueDate : "",
        paymentMethod: supplier.defaultPaymentMethod,
        bankAccountOverride: null,
        items: [],
        intro: supplier.defaultIntro,
        note: "",
        orderNumber: "",
      },
    };
  },
});

export const prepareInvoice = defineOperation({
  name: "prepare_invoice",
  description:
    "Get supplier billing fields, appearance, payment method, introduction and default dates for a new invoice, without saving it.",
  permission: "invoice:write",
  kind: "read",
  input: businessInput,
  output: invoiceInput,
  async run(context, input) {
    return (await prepareInvoiceEditor.run(context, input)).draft;
  },
});

// Keep the full set of payment destinations outside individual invoice snapshots.
export const listInvoiceBankAccounts = defineOperation({
  name: "list_invoice_bank_accounts",
  description: "List the profile's default and additional CZK accounts for bank transfers.",
  permission: "invoice:write",
  kind: "read",
  input: businessInput,
  output: invoiceBankAccounts,
  async run({ tx, business }) {
    const [accounts] = await tx
      .select({
        bankAccount: supplierSettings.bankAccount,
        additionalBankAccounts: supplierSettings.additionalBankAccounts,
      })
      .from(supplierSettings)
      .where(eq(supplierSettings.organizationId, business.id));
    return accounts ?? { bankAccount: "", additionalBankAccounts: [] };
  },
});

function activeCustomer(organizationId: string, buyer: typeof customer.$inferSelect | null) {
  if (!buyer || buyer.archived) return null;
  const { searchText: _, ...record } = buyer;
  return copyCustomer(organizationId, record);
}

function activeCatalogFilter(organizationId: string, catalogIds: string[]) {
  return and(
    eq(catalogItem.organizationId, organizationId),
    eq(catalogItem.archived, false),
    inArray(catalogItem.id, catalogIds)
  );
}

async function activeCatalog(tx: Transaction, organizationId: string, catalogIds: string[]) {
  const rows = catalogIds.length
    ? await tx.select().from(catalogItem).where(activeCatalogFilter(organizationId, catalogIds))
    : [];
  return rows.map(({ searchText: _, ...item }) => copyCatalogItem(organizationId, item));
}

export const readInvoiceSources = defineOperation({
  name: "read_invoice_sources",
  description:
    "Fetch current customer and catalog billing fields for review. Archived or missing sources are omitted.",
  permission: "directory:read",
  kind: "read",
  input: invoiceSourcesInput,
  output: invoiceSources,
  async run({ tx }, { organizationId, customerId, catalogIds }) {
    const [buyer] = customerId
      ? await tx
          .select()
          .from(customer)
          .where(
            and(
              eq(customer.organizationId, organizationId),
              eq(customer.archived, false),
              eq(customer.id, customerId)
            )
          )
      : [];
    return {
      customer: activeCustomer(organizationId, buyer ?? null),
      catalog: await activeCatalog(tx, organizationId, catalogIds),
    };
  },
});

type Copy = InvoiceInput["supplier"] | NonNullable<InvoiceInput["customer"]>;

// Trust persisted values and the actual profile-scoped source only. A partial refresh
// may replace selected fields with current source values while retaining the rest.
function validateCopy(input: Copy, saved: Copy | undefined, latest: Copy) {
  if (isDeepStrictEqual(saved, input)) return;
  if (
    input.sourceVersion > latest.sourceVersion ||
    input.sourceVersion < (saved?.sourceVersion ?? 0)
  )
    throw new OperationError("conflict");
  // An unrelated setting (e.g. a due-date default) can change the supplier's version.
  if (isDeepStrictEqual(input.fields, latest.fields)) return;
  if (!saved || input.sourceVersion !== latest.sourceVersion) throw new OperationError("conflict");
  const before: Record<string, string> = saved.fields;
  const current: Record<string, string> = latest.fields;
  for (const [field, value] of Object.entries(input.fields)) {
    if (value !== before[field] && value !== current[field]) throw new OperationError("conflict");
  }
}

function validateSources(
  input: InvoiceInput,
  previous: Invoice | undefined,
  latest: InvoiceInput["supplier"],
  policy: SnapshotPolicy,
  linked: typeof customer.$inferSelect | null,
  catalog: Record<string, number> | null
) {
  const { organizationId, supplier, customer: buyer } = input;
  if (
    supplier.organizationId !== organizationId ||
    (buyer && buyer.organizationId !== organizationId)
  ) {
    throw new OperationError("invalid_input");
  }
  if (policy === "live") validateCopy(supplier, previous?.supplier, latest);
  else if (supplier.sourceVersion > latest.sourceVersion) throw new OperationError("conflict");
  if (policy === "paidAccount") {
    // The owner-only batch already verified the approval and net payment.
    // Permit only a historical snapshot account and clearing the override.
    if (!previous || previous.paymentMethod !== "bank") throw new OperationError("conflict");
    const expected = z.object(invoiceInput.shape).parse(previous);
    expected.supplier.fields.bankAccount = supplier.fields.bankAccount;
    expected.bankAccountOverride = null;
    if (!isDeepStrictEqual(input, expected)) throw new OperationError("conflict");
  }
  if (
    policy === "billing" &&
    (!previous ||
      supplier.sourceVersion < previous.supplier.sourceVersion ||
      supplier.fields.bankAccount !== previous.supplier.fields.bankAccount ||
      supplier.fields.vatStatus !== previous.supplier.fields.vatStatus ||
      buyer?.sourceId !== previous.customer?.sourceId ||
      buyer?.sourceVersion !== previous.customer?.sourceVersion)
  )
    throw new OperationError("conflict");
  const savedBuyer =
    buyer && previous?.customer?.sourceId === buyer.sourceId ? previous.customer : undefined;
  if (policy === "historical" && buyer) {
    // History may predate archiving, but its link must still belong to this profile.
    if (!linked) throw new OperationError("not_found");
    if (buyer.sourceVersion > linked.version) throw new OperationError("conflict");
  }
  // Existing lines are independent of later catalog edits and archiving. Newly
  // selected items must belong to this profile and match the version the caller saw.
  const before = new Map(previous?.items.map((item) => [item.id, item]));
  const sources = new Map<string, number>();
  for (const item of input.items) {
    if (!item.sourceId || !item.sourceVersion) continue;
    const saved = before.get(item.id);
    if (saved?.sourceId === item.sourceId && saved.sourceVersion === item.sourceVersion) continue;
    if (sources.has(item.sourceId) && sources.get(item.sourceId) !== item.sourceVersion)
      throw new OperationError("conflict");
    sources.set(item.sourceId, item.sourceVersion);
  }
  if (buyer && policy === "live" && !isDeepStrictEqual(savedBuyer, buyer)) {
    const active = activeCustomer(organizationId, linked);
    if (!active) throw new OperationError("not_found");
    validateCopy(buyer, savedBuyer, active);
  }
  for (const id of sources.keys()) {
    if (catalog?.[id] === undefined) throw new OperationError("not_found");
  }
  for (const [id, version] of sources) {
    if (catalog?.[id] !== version) throw new OperationError("conflict");
  }
}

type ReviewedCorrection = "billing" | "paidAccount";
type SnapshotPolicy = "live" | "historical" | ReviewedCorrection;
type WriteMode = "save" | "issue" | "correct";
type FormTarget = "draft" | "correction";
type FormInput = z.output<typeof invoicePreviewInput> & { requestId?: string };

// Read the document, its idempotency keys and its two single-row sources in one
// round trip. The organization exists even for a brand new draft with no settings.
async function formState(tx: Transaction, input: FormInput) {
  const { organizationId, requestId, id, version } = input;
  const customerId = input.invoice.customer?.sourceId;
  const catalogIds = [...new Set(input.invoice.items.flatMap((item) => item.sourceId ?? []))];
  const [state] = await tx
    .select({
      stored: invoice,
      settings: supplierSettings,
      linked: customer,
      // Only new links need a version check. Manual invoices skip the catalog entirely.
      catalog: catalogIds.length
        ? sql<Record<string, number> | null>`(
            select json_object_agg(${catalogItem.id}, ${catalogItem.version})
            from ${catalogItem} where ${activeCatalogFilter(organizationId, catalogIds)}
          )`
        : sql<null>`null`,
      receipt: {
        requestHash: invoiceChange.requestHash,
        version: invoiceChange.version,
        id: invoiceChange.invoiceId,
      },
      // Deleting a draft keeps its receipts, so the ID cannot be reused.
      used: version
        ? sql<boolean>`false`
        : sql<boolean>`exists (
            select 1 from ${invoiceChange}
            where ${invoiceChange.organizationId} = ${organizationId} and ${invoiceChange.invoiceId} = ${id}
          )`,
    })
    .from(organization)
    .leftJoin(invoice, key(input))
    .leftJoin(supplierSettings, eq(supplierSettings.organizationId, organization.id))
    .leftJoin(
      customer,
      customerId
        ? and(eq(customer.organizationId, organization.id), eq(customer.id, customerId))
        : sql`false`
    )
    .leftJoin(
      invoiceChange,
      requestId
        ? and(
            eq(invoiceChange.organizationId, organizationId),
            eq(invoiceChange.requestId, requestId)
          )
        : sql`false`
    )
    .where(eq(organization.id, organizationId));
  if (!state) throw new OperationError("not_found");
  return state;
}

async function checkForm(
  { tx, business }: Context,
  input: FormInput,
  target: FormTarget,
  {
    policy = "live",
    allocateNumber = false,
    state,
  }: {
    policy?: SnapshotPolicy;
    allocateNumber?: boolean;
    state?: Awaited<ReturnType<typeof formState>>;
  } = {}
) {
  const { invoice: values, organizationId, version } = input;
  if (values.organizationId !== organizationId) throw new OperationError("invalid_input");
  const { stored, receipt, used, settings, linked, catalog } =
    state ?? (await formState(tx, input));
  if (version && !stored) throw new OperationError("not_found");
  if ((stored?.version ?? 0) !== version) throw new OperationError("conflict");
  if (stored?.lockedAt || stored?.creditOfId || stored?.creditVersion)
    throw new OperationError("conflict");
  if ((target === "correction") !== Boolean(stored?.number)) throw new OperationError("conflict");
  if (policy !== "historical" && !stored?.importSource && hasNegativeLines(values))
    throw new OperationError("invalid_input", [{ field: "invoice.items", code: "import_only" }]);
  // Import previews can specify a future request ID. Writes replay matching
  // receipts before reaching this point.
  if (!version && (used || (policy === "historical" && receipt)))
    throw new OperationError("conflict");
  const year = Number((values.issueDate || pragueToday()).slice(0, 4));
  const { supplier, nextNumber } = await supplierForYear(
    tx,
    business,
    year,
    allocateNumber,
    settings
  );
  // An import records the account printed on the original supplier snapshot.
  // Never add it to the profile. Live invoices still validate the complete
  // supplier in validateSources and a new override must be a saved account.
  // Removal from settings must not invalidate a previously saved choice.
  const account =
    values.bankAccountOverride === undefined
      ? (stored?.bankAccountOverride ?? null)
      : values.bankAccountOverride;
  if (
    account !== null &&
    account !== stored?.bankAccountOverride &&
    account !== supplier.bankAccount &&
    !supplier.additionalBankAccounts.includes(account)
  )
    throw new OperationError("conflict");
  const previous = stored ? toRecord(stored) : undefined;
  const latest = copySupplier(organizationId, supplier);
  validateSources(values, previous, latest, policy, linked, catalog);
  // An issued document without appearance uses the legacy template until
  // the user explicitly selects a new design.
  const savedAppearance = previous ? previous.appearance : supplier.appearance;
  const appearance = values.appearance
    ? { ...savedAppearance, ...values.appearance }
    : savedAppearance;
  // Never let a browser or integration attach a guessed key or swap image roles.
  for (const key of ["logoId", "stampId"] as const) {
    const id = appearance?.[key];
    if (id && id !== savedAppearance?.[key] && id !== supplier.appearance[key])
      throw new OperationError("conflict");
  }
  return {
    previous,
    supplier,
    nextNumber,
    year,
    bankAccountOverride: account,
    appearance,
    intro: values.intro ?? previous?.intro ?? supplier.defaultIntro,
    totals: calculateDraftTotals(values.items),
  };
}

const previewOutput = z.strictObject({
  invoice: invoiceInput,
  totals: invoiceRecord.shape.totals,
  number: invoiceRecord.shape.number.optional(),
  symbol: invoiceRecord.shape.variableSymbol.optional(),
});

async function preview(
  context: Context,
  input: z.output<typeof invoicePreviewInput>,
  target: FormTarget
) {
  const { previous, bankAccountOverride, appearance, intro, totals } = await checkForm(
    context,
    input,
    target
  );
  return {
    invoice: { ...input.invoice, bankAccountOverride, appearance, intro },
    totals,
    ...(previous?.number ? { number: previous.number, symbol: previous.variableSymbol } : {}),
  };
}

export const previewInvoice = defineOperation({
  name: "preview_invoice",
  description:
    "Preview a new invoice or draft and calculate totals without saving or assigning a number.",
  permission: "invoice:write",
  kind: "read",
  input: invoicePreviewInput,
  output: previewOutput,
  run: (context, input) => preview(context, input, "draft"),
});

export const previewInvoiceCorrection = defineOperation({
  name: "preview_invoice_correction",
  description:
    "Preview changes to an issued invoice and calculate totals without saving a revision.",
  permission: "invoice:corrections:write",
  kind: "read",
  input: invoiceCorrection.omit({ requestId: true }),
  output: previewOutput,
  run: (context, input) => preview(context, input, "correction"),
});

// A preview computes the same number, symbol and expected total as issuance.
// The final insert under the organization lock still decides availability.
function issueFields(
  {
    supplier,
    nextNumber,
    year,
    totals,
  }: Pick<Awaited<ReturnType<typeof checkForm>>, "supplier" | "nextNumber" | "year" | "totals">,
  imported?: z.output<typeof invoiceImportPreview>
) {
  if (
    imported?.expectedGrossHalere !== undefined &&
    imported.expectedGrossHalere !== totals.grossHalere
  )
    throw new OperationError("invalid_input", [{ field: "expectedGrossHalere", code: "custom" }]);
  const original = imported?.numbering === "original";
  if (!original && nextNumber > 999999) throw new OperationError("conflict");
  return {
    ...(imported ? { importSource: imported.source, importId: imported.externalId } : {}),
    number: imported?.number ?? formatInvoiceNumber({ ...supplier, nextNumber }, year),
    sequence: original ? null : nextNumber,
    seriesYear: original ? null : year,
    variableSymbol:
      imported?.variableSymbol !== undefined
        ? imported.variableSymbol
        : !original && supplier.variableSymbol
          ? formatVariableSymbol({ ...supplier, nextNumber }, year)
          : null,
  };
}

export const previewInvoiceImport = defineOperation({
  name: "preview_invoice_import",
  description:
    "Validate a proposed historical import, including signed lines, source ID and number availability. Returns a proposed number, symbol and totals. No invoice, tag, payment, number or request ID is reserved. Recheck before writing with import_invoice.",
  permission: "invoice:write",
  additionalPermissions: ["invoice:read"],
  kind: "read",
  input: invoiceImportPreview,
  output: previewOutput,
  async run(context, input) {
    const checked = await checkForm(context, input, "draft", {
      policy: "historical",
      allocateNumber: input.numbering === "automatic",
    });
    const { bankAccountOverride, appearance, intro, totals } = checked;
    const values = { ...input.invoice, bankAccountOverride, appearance, intro };
    if (invoiceIssues(values).length) throw new OperationError("invalid_input");
    const { number, variableSymbol } = issueFields(checked, input);
    const [existing] = await context.tx
      .select({ id: invoice.id })
      .from(invoice)
      .where(
        and(
          eq(invoice.organizationId, input.organizationId),
          or(
            eq(invoice.number, number),
            and(eq(invoice.importSource, input.source), eq(invoice.importId, input.externalId))
          )
        )
      )
      .limit(1);
    if (existing) throw new OperationError("duplicate");
    return { invoice: values, totals, number, symbol: variableSymbol };
  },
});

// Old receipts hashed UUIDs as supplied, before normalization. Only recover
// the spelling of the same reference from the matching saved revision.
function originalSourceCase<T extends { sourceId: string | null }>(value: T, stored: unknown) {
  const id = stored && typeof stored === "object" && "sourceId" in stored ? stored.sourceId : null;
  return typeof id === "string" && id.toLowerCase() === value.sourceId
    ? { ...value, sourceId: id }
    : value;
}

function invoiceRequestHash(
  type: string,
  input: z.output<typeof invoiceWrite>,
  legacy?: typeof invoice.$inferSelect
) {
  const payload = { ...input.invoice };
  if (legacy) {
    if (payload.customer) payload.customer = originalSourceCase(payload.customer, legacy.customer);
    const items = legacy.items;
    if (Array.isArray(items))
      payload.items = payload.items.map((item, index) => originalSourceCase(item, items[index]));
  }
  // Old clients always cleared an omitted override. Give both new draft
  // actions distinct receipts so neither can match the other's legacy fallback.
  const draft = !legacy && input.version > 0 && type !== "corrected";
  if (!draft && payload.bankAccountOverride === null) payload.bankAccountOverride = undefined;
  return createHash("sha256")
    .update(JSON.stringify([type, { ...input, invoice: payload }]))
    .update(draft && payload.bankAccountOverride === undefined ? "keep-draft-account" : "")
    .digest("hex");
}

async function persist(
  context: Context,
  input: z.output<typeof invoiceWrite>,
  mode: WriteMode,
  {
    recurringId,
    correction,
    imported,
  }: {
    recurringId?: string;
    correction?: ReviewedCorrection;
    imported?: z.output<typeof invoiceImport>;
  } = {}
) {
  const { tx, actor } = context;
  const { organizationId, id, version, invoice: submitted, requestId } = input;
  const type =
    mode === "save" ? (version ? "updated" : "created") : mode === "issue" ? "issued" : "corrected";
  const requestHash = invoiceRequestHash(type, input);
  const state = await formState(tx, input);
  const { receipt, stored: existing } = state;
  if (receipt) {
    if (receipt.id !== id.toLowerCase()) throw new OperationError("conflict");
    if (!existing || receipt.version !== existing.version) throw new OperationError("conflict");
    if (
      receipt.requestHash !== requestHash &&
      ((submitted.bankAccountOverride == null && existing.bankAccountOverride !== null) ||
        receipt.requestHash !== invoiceRequestHash(type, input, existing))
    )
      throw new OperationError("conflict");
    return toRecord(existing);
  }
  const { previous, supplier, nextNumber, year, bankAccountOverride, appearance, intro, totals } =
    await checkForm(context, input, mode === "correct" ? "correction" : "draft", {
      policy: imported ? "historical" : correction,
      allocateNumber: mode === "issue" && imported?.numbering !== "original",
      state,
    });
  const values = { ...submitted, bankAccountOverride };
  if (mode !== "save" && invoiceIssues(values).length) throw new OperationError("invalid_input");
  if (
    mode === "correct" &&
    previous &&
    !invoiceChanges(previous, { ...previous, ...values, appearance, intro, totals }).length
  )
    throw new OperationError("invalid_input");
  const now = new Date();
  const issuance =
    mode === "issue"
      ? { ...issueFields({ supplier, nextNumber, year, totals }, imported), issuedAt: now }
      : null;
  const changes = {
    ...values,
    intro,
    appearance: appearance ?? null,
    ...totals,
    ...issuance,
    id,
    version: version + 1,
    issueDate: values.issueDate || null,
    dueDate: values.dueDate || null,
    taxDate: values.taxDate || null,
    customerId: values.customer?.sourceId ?? null,
    updatedAt: now,
    searchText: searchText(
      values,
      issuance?.number ?? previous?.number ?? null,
      issuance?.variableSymbol ?? previous?.variableSymbol ?? null,
      totals.grossHalere
    ),
  };
  // A new format may reproduce a number from another year. Draft updates
  // lack INSERT's ON CONFLICT, so check the same key under the profile lock.
  const numberAvailable =
    version && issuance
      ? notExists(
          tx
            .select({ id: invoice.id })
            .from(invoice)
            .where(
              and(eq(invoice.organizationId, organizationId), eq(invoice.number, issuance.number))
            )
        )
      : undefined;
  const [saved] = version
    ? await tx
        .update(invoice)
        .set(changes)
        .where(
          and(
            key(input),
            eq(invoice.version, version),
            isNull(invoice.lockedAt),
            numberAvailable,
            mode === "correct" ? isNotNull(invoice.number) : isNull(invoice.number)
          )
        )
        .returning()
    : await tx
        .insert(invoice)
        .values({
          ...changes,
          createdAt: now,
          ...(recurringId ? { recurringId, recurringDate: values.issueDate } : {}),
        })
        .onConflictDoNothing()
        .returning();
  if (!saved) throw new OperationError(imported ? "duplicate" : "conflict");
  if (imported?.tags?.length) await changeInvoiceTags(tx, organizationId, [id], imported.tags);
  await tx.insert(invoiceChange).values({
    organizationId,
    requestId,
    requestHash,
    invoiceId: id,
    version: saved.version,
    type,
    previousInvoice: mode === "correct" ? previous : null,
    at: now,
    userId: actor.userId,
    surface: actor.surface ?? "ui",
  });
  return toRecord(saved);
}

// Internal only. Called with the same organization lock as an interactive issue.
export function issueScheduledInvoice(
  tx: Transaction,
  business: Context["business"],
  userId: string,
  recurringId: string,
  values: z.output<typeof invoiceInput>
) {
  return persist(
    { tx, business, actor: { userId, surface: "scheduler" } },
    {
      organizationId: business.id,
      invoice: values,
      version: 0,
      id: randomUUID(),
      requestId: randomUUID(),
    },
    "issue",
    { recurringId }
  );
}

export const saveInvoiceDraft = defineOperation({
  name: "save_invoice_draft",
  description:
    "Save a draft without assigning a number. Supply a UUID and version 0 for a new invoice. Retry the identical request with the same requestId.",
  permission: "invoice:write",
  kind: "write",
  input: invoiceWrite,
  output: invoiceRecord,
  run: (context, input) => persist(context, input, "save"),
});

export const issueInvoice = defineOperation({
  name: "issue_invoice",
  description:
    "Issue a new invoice or a draft at its current version. Assign a number from the profile series without sending email. Keep the requestId for retries.",
  permission: "invoice:write",
  kind: "write",
  input: invoiceWrite,
  output: invoiceRecord,
  run: (context, input) => persist(context, input, "issue"),
});

export const importInvoice = defineOperation({
  name: "import_invoice",
  description:
    "Import a historical issued invoice without emailing. Check list_invoices by source and externalId before creating it. Preserve the original billing fields, number and variable symbol or choose automatic numbering. Use invoice.supplier.fields.bankAccount for the original domestic account even if absent from the profile, with bankAccountOverride null. Historical discounts and rounding may use negative priceHalere. Supply stable source, externalId and UUIDs. Retry the identical request with the same requestId.",
  permission: "invoice:write",
  kind: "write",
  input: invoiceImport,
  output: invoiceRecord,
  // Keep the entire parsed import in the receipt, including source, numbering, VS and tags.
  run: (context, input) => persist(context, input, "issue", { imported: input }),
});

export const correctInvoiceBilling = defineOperation({
  name: "correct_invoice_billing",
  description:
    "Correct only the specified supplier or customer billing fields on one issued invoice, retaining its number, variable symbol, bank account, VAT regime and previous versions. To restore a paid invoice's historical bank account, use preview_bulk_supplier_corrections then apply_bulk_supplier_corrections. Does not edit the profile or directory.",
  permission: "invoice:corrections:write",
  kind: "write",
  input: billingCorrection,
  output: invoiceRecord,
  async run(context, { organizationId, id, requestId, version, supplier, customer }) {
    const saved = await getIssuedRevision(context.tx, { organizationId, id, version });
    if (!saved.customer) throw new OperationError("conflict");
    const result = invoiceInput.safeParse({
      ...z.object(invoiceInput.shape).parse(saved),
      supplier: { ...saved.supplier, fields: { ...saved.supplier.fields, ...supplier } },
      customer: {
        ...saved.customer,
        fields: {
          ...saved.customer.fields,
          ...customer,
          dic:
            customer?.dic === groupVatMarker
              ? saved.customer.fields.dic
              : (customer?.dic ?? saved.customer.fields.dic),
        },
      },
    });
    if (!result.success) throw new OperationError("invalid_input");
    return persist(
      context,
      { organizationId, id, requestId, version, invoice: result.data },
      "correct",
      { correction: "billing" }
    );
  },
});

async function creditReceipt(tx: Transaction, organizationId: string, requestId: string) {
  const [receipt] = await tx
    .select({ hash: invoiceChange.requestHash, id: invoiceChange.invoiceId })
    .from(invoiceChange)
    .where(
      and(eq(invoiceChange.organizationId, organizationId), eq(invoiceChange.requestId, requestId))
    );
  return receipt;
}

// Preview and issue read the same invoice revision and remaining line amounts.
// The write rechecks everything under the profile lock before allocating a number.
async function prepareCredit(
  { tx, business }: Pick<Context, "tx" | "business">,
  input: Omit<CreditNoteInput, "requestId">
) {
  const payments = paymentTotals(tx, input.organizationId, input.id);
  const [result] = await tx
    .select({ row: invoice, balance: payments.fields })
    .from(invoice)
    .leftJoin(payments.source, eq(invoice.id, payments.source.invoiceId))
    .where(key(input));
  if (!result) throw new OperationError("not_found");
  const { row, balance } = result;
  if (!row.number || row.creditOfId)
    throw new OperationError("conflict", [{ field: "id", code: "expected_issued_invoice" }]);
  if (row.version !== input.version)
    throw new OperationError("conflict", [{ field: "version", code: "stale" }]);
  if (balance.paymentVersion !== input.paymentVersion)
    throw new OperationError("conflict", [{ field: "paymentVersion", code: "stale" }]);
  if (row.creditedHalere >= row.grossHalere)
    throw new OperationError("conflict", [{ field: "lines", code: "nothing_creditable" }]);
  const original = toRecord(row);
  const { creditable } = await creditDetails(tx, original, row.creditVersion);
  const { credit, items, totals } = creditContents(original, creditable, input);
  const year = Number(input.issueDate.slice(0, 4));
  const { supplier, nextNumber } = await supplierForYear(tx, business, year);
  if (nextNumber > 999999) throw new OperationError("duplicate");
  const number = formatInvoiceNumber({ ...supplier, nextNumber }, year);
  const creditedHalere = row.creditedHalere - totals.grossHalere;
  return {
    row,
    original,
    balance,
    credit,
    items,
    totals,
    creditedHalere,
    year,
    nextNumber,
    number,
  };
}

export const previewCreditNote = defineOperation({
  name: "preview_credit_note",
  description:
    "Preview a VAT credit or non-VAT cancellation without saving, reserving a number, refunding or sending email. Use the original invoice version, settlement.paymentVersion and creditable lines from read_invoice. For issue_credit_note, retain these input versions and supply an unused requestId. You may reuse the ID from this preview.",
  permission: "invoice:credits:write",
  additionalPermissions: ["invoice:read"],
  kind: "read",
  input: creditNoteInput.extend({
    requestId: creditNoteInput.shape.requestId
      .optional()
      .describe("Optional future request ID. Checked but not reserved."),
  }),
  output: z.strictObject({
    type: z.enum(["credit", "cancellation"]),
    number: z
      .string()
      .describe("Proposed number. Another issue can take this number before posting."),
    issueDate: creditNoteInput.shape.issueDate,
    taxDate: creditNoteInput.shape.taxDate,
    credit: invoiceRecord.shape.credit.unwrap(),
    totals: invoiceRecord.shape.totals.describe("Signed credit totals in whole haléře."),
    settlementBefore: invoiceSettlement.describe("Current balance on the original invoice."),
    settlementAfter: invoiceSettlement.describe(
      "Projected balance on the original after crediting. Overpaid amounts are not automatically refunded."
    ),
  }),
  async run(context, input) {
    const { organizationId, requestId, issueDate, taxDate } = input;
    if (requestId && (await creditReceipt(context.tx, organizationId, requestId)))
      throw new OperationError("conflict", [{ field: "requestId", code: "already_used" }]);
    const { row, original, balance, credit, totals, creditedHalere, number } = await prepareCredit(
      context,
      input
    );
    // Issuance enforces uniqueness with the insert itself.
    const [existing] = await context.tx
      .select({ id: invoice.id })
      .from(invoice)
      .where(and(eq(invoice.organizationId, organizationId), eq(invoice.number, number)));
    if (existing) throw new OperationError("duplicate");
    return {
      type: original.supplier.fields.vatStatus === "payer" ? "credit" : "cancellation",
      number,
      issueDate,
      taxDate,
      credit,
      totals,
      settlementBefore: settlement(row.grossHalere, balance),
      settlementAfter: settlement(row.grossHalere, {
        ...balance,
        creditedHalere,
        paymentVersion: balance.paymentVersion + 1,
      }),
    } as const;
  },
});

export const issueCreditNote = defineOperation({
  name: "issue_credit_note",
  description:
    "Issue a separate numbered credit note or non-VAT cancellation against the latest invoice. Reduces the balance. Does not send email or refund money. Read the invoice first and supply positive net amounts for selected original lines. Review preview_credit_note when available.",
  permission: "invoice:credits:write",
  kind: "write",
  input: creditNoteInput,
  output: invoiceRecord,
  async run({ tx, business, actor }, input) {
    const { organizationId, requestId, issueDate, taxDate } = input;
    const requestHash = createHash("sha256")
      .update(JSON.stringify(["credit", input]))
      .digest("hex");
    const receipt = await creditReceipt(tx, organizationId, requestId);
    if (receipt) {
      if (receipt.hash !== requestHash) throw new OperationError("conflict");
      return getIssuedRevision(tx, { organizationId, id: receipt.id });
    }

    const { row, original, credit, items, totals, creditedHalere, year, nextNumber, number } =
      await prepareCredit({ tx, business }, input);
    const id = randomUUID();
    const now = new Date();
    const fields = {
      organizationId,
      supplier: original.supplier,
      customer: original.customer,
      issueDate,
      dueDate: issueDate,
      taxDate,
      paymentMethod: original.paymentMethod,
      bankAccountOverride: original.bankAccountOverride,
      // The pre-template renderer cannot issue credits. Keep its original
      // fallback independent of the current default for new invoices.
      appearance: {
        ...(original.appearance ?? { template: "classic-v1", color: "plum" }),
        qrPayment: false,
      },
      items,
      note: "",
      orderNumber: original.orderNumber,
    };
    const [created] = await tx
      .insert(invoice)
      .values({
        ...fields,
        ...totals,
        id,
        version: 1,
        number,
        taxDate: taxDate || null,
        seriesYear: year,
        sequence: nextNumber,
        creditOfId: row.id,
        credit,
        customerId: row.customerId,
        createdAt: now,
        updatedAt: now,
        issuedAt: now,
        searchText:
          searchText(fields, number, null, totals.grossHalere) +
          " " +
          foldInvoice(
            [
              creditTitle(original),
              original.supplier.fields.vatStatus === "payer" ? "dobropis" : "",
              row.number,
              credit.reason,
            ].join(" ")
          ),
      })
      .onConflictDoNothing()
      .returning();
    if (!created) throw new OperationError("duplicate");
    await tx
      .update(invoice)
      .set({
        creditedHalere,
        creditVersion: row.creditVersion + 1,
      })
      .where(key(input));
    await tx.insert(invoiceChange).values({
      organizationId,
      requestId,
      requestHash,
      invoiceId: id,
      version: 1,
      type: "issued",
      at: now,
      userId: actor.userId,
      surface: actor.surface ?? "ui",
    });
    return toRecord(created);
  },
});

// Only used for reviewed supplier changes. Other invoice edits retain live source checks.
export function correctSupplierSnapshot(
  context: Context,
  write: z.output<typeof invoiceWrite>,
  correction: ReviewedCorrection
) {
  return persist(context, write, "correct", { correction });
}

export const correctInvoice = defineOperation({
  name: "correct_invoice",
  description:
    "Correct an issued invoice at its current version. Submit all editable fields and a new requestId. The original number and prior revisions are preserved.",
  permission: "invoice:corrections:write",
  kind: "write",
  input: invoiceCorrection,
  output: invoiceRecord,
  run: (context, input) => persist(context, input, "correct"),
});

export const deleteInvoiceDraft = defineOperation({
  name: "delete_invoice_draft",
  description: "Delete a draft at its current version. Issued invoices cannot be deleted.",
  permission: "invoice:write",
  kind: "write",
  input: recordKey.extend({ version: invoiceRecord.shape.version }),
  output: z.strictObject({ id: z.uuid() }),
  async run({ tx }, input) {
    const [removed] = await tx
      .delete(invoice)
      .where(and(key(input), eq(invoice.version, input.version), isNull(invoice.number)))
      .returning({ id: invoice.id });
    if (removed) return removed;
    const [found] = await tx.select({ id: invoice.id }).from(invoice).where(key(input));
    throw new OperationError(found ? "conflict" : "not_found");
  },
});
