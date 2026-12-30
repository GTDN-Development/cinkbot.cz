import { createHash } from "node:crypto";
import {
  and,
  between,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import type { z } from "zod";
import { invoice, invoiceDelivery, invoicePayment as payment, invoiceTagLink } from "@cinkbot/db";
import {
  invoiceActivity,
  invoiceActivityInput,
  invoiceActivityRows,
  invoiceActivityRowsInput,
  invoiceExport,
  invoiceExportInput,
  invoiceList,
  invoiceRowList,
  invoiceSummaryList,
  invoiceListInput,
  type InvoiceList,
  type InvoiceRow,
} from "./invoice.ts";
import { defineOperation, OperationError, type Transaction } from "./operations.ts";
import { paymentTotals, settlement, signedPayment } from "./invoice-payment-operations.ts";
import { resolveReportWindow } from "./report-period.ts";
import { assignedInvoiceTags, invoiceTagFilter } from "./invoice-tag-operations.ts";
import { pragueToday } from "./supplier-operations.ts";
import { invoiceSearch } from "./search-queries.ts";
import { toRecord } from "./invoice-record.ts";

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

function invoiceSelection(
  tx: Transaction,
  input: Omit<z.output<typeof invoiceListInput>, "limit" | "offset">,
  today = pragueToday()
) {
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
  // Narrow the payment set for a single contact or imported document.
  // PostgreSQL can still choose a hash join for a customer with many invoices.
  const scope =
    input.customerId || input.recurringId || input.externalId
      ? inArray(payment.invoiceId, tx.select({ id: invoice.id }).from(invoice).where(matches))
      : undefined;
  const { source, fields: totals } = paymentTotals(tx, input.organizationId, scope);
  const due = sql`${invoice.grossHalere} - ${invoice.creditedHalere}`;
  const unpaid = and(issued, sql`${due} > ${totals.paidHalere}`);
  const paid = and(
    issued,
    isNull(invoice.creditOfId),
    sql`${due} <= ${totals.paidHalere} and (${invoice.creditedHalere} = 0 or ${totals.paidHalere} > 0)`
  );
  const overdue = and(unpaid, lt(invoice.dueDate, today));
  const filter = { all: undefined, issued, draft, overdue, unpaid, paid }[input.status];
  return { matches, order, source, totals, due, issued, draft, overdue, unpaid, paid, filter };
}

// Fold Czech accents like the search index does, without a database extension.
function sortText(value: SQLWrapper) {
  return sql`lower(regexp_replace(normalize(${value}, NFD) collate "C", '[\u0300-\u036f]', '', 'g'))`;
}

function invoiceListOrder(
  { sort, direction, search, recurringId, status }: z.output<typeof invoiceListInput>,
  { order, issued, draft, due, totals, overdue }: ReturnType<typeof invoiceSelection>
) {
  // Keep exact search hits, recurring runs and draft ordering. Older clients
  // can explicitly request saved/desc for the previous modification order.
  if (!sort) {
    if (search || recurringId || status === "draft") return order;
    sort = "issueDate";
    direction = "desc";
  }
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

// Extract just the first line and the parties' display fields in PostgreSQL.
// A page of a hundred long invoices should cost no more to transfer than short ones.
const listFields = {
  id: invoice.id,
  organizationId: invoice.organizationId,
  version: invoice.version,
  number: invoice.number,
  variableSymbol: invoice.variableSymbol,
  issueDate: invoice.issueDate,
  dueDate: invoice.dueDate,
  updatedAt: invoice.updatedAt,
  paymentMethod: invoice.paymentMethod,
  bankAccount: sql<string>`coalesce(${invoice.bankAccountOverride}, ${invoice.supplier} #>> '{fields,bankAccount}')`,
  supplierName: sql<string>`${invoice.supplier} #>> '{fields,name}'`,
  vatStatus: sql<
    InvoiceRow["supplier"]["fields"]["vatStatus"]
  >`${invoice.supplier} #>> '{fields,vatStatus}'`,
  customerId: invoice.customerId,
  name: sql<string>`${invoice.customer} #>> '{fields,name}'`,
  email: sql<string>`${invoice.customer} #>> '{fields,email}'`,
  original: sql<string | null>`${invoice.credit} ->> 'originalNumber'`,
  firstItemName: sql<string | null>`${invoice.items} #>> '{0,name}'`,
  itemCount: sql<number>`jsonb_array_length(${invoice.items})`,
  grossHalere: invoice.grossHalere,
  lockVersion: invoice.lockVersion,
  lockedAt: invoice.lockedAt,
};

function invoicePage<T extends typeof invoice | typeof listFields>(
  tx: Transaction,
  row: T,
  input: z.output<typeof invoiceListInput>,
  selection: ReturnType<typeof invoiceSelection>
) {
  const { matches, filter, source, totals } = selection;
  const order = invoiceListOrder(input, selection);
  const where = and(matches, filter);
  const fields = { row, tags: assignedInvoiceTags, summary: mailSummary(tx) };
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
  const payments = paymentTotals(tx, input.organizationId, eq(payment.invoiceId, invoice.id));
  return tx
    .select({ ...fields, totals: payments.fields })
    .from(invoice)
    .innerJoin(page, and(eq(invoice.id, page.id), eq(invoice.organizationId, input.organizationId)))
    .leftJoinLateral(payments.source, sql`true`)
    .orderBy(...order);
}

async function invoiceResults<T extends typeof invoice | typeof listFields>(
  tx: Transaction,
  input: z.output<typeof invoiceListInput>,
  fields: T
) {
  const selection = invoiceSelection(tx, input);
  const { matches, source, totals, due, issued, draft, overdue, unpaid, paid, filter } = selection;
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
          sql`coalesce(sum(${source.paymentCount}) filter (where ${originals}), 0)`.mapWith(Number),
        refundCount:
          sql`coalesce(sum(${source.refundCount}) filter (where ${originals}), 0)`.mapWith(Number),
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
  const rows = input.offset >= counts.total ? [] : await invoicePage(tx, fields, input, selection);
  return { counts, rows };
}

type PageRow = Awaited<ReturnType<typeof invoicePage>>[number];

function listMetadata({ row, totals, tags, summary }: PageRow) {
  return {
    ...summary,
    tags,
    lockVersion: row.lockVersion,
    ...(row.lockedAt ? { lockedAt: row.lockedAt.toISOString() } : {}),
    settlement: row.number ? settlement(row.grossHalere, totals) : null,
  };
}

function activityScope(tx: Transaction, input: z.output<typeof invoiceActivityInput>) {
  const today = pragueToday();
  const { from, to } = resolveReportWindow(input, today);
  const { matches, issued, filter, source } = invoiceSelection(tx, input, today);
  // Filter on the current invoice status before selecting dates. Only status
  // filters based on the balance need to aggregate the entire payment history.
  const documents = tx
    .select({
      id: invoice.id,
      number: sql<string>`${invoice.number}`.as("number"),
      customerName: listFields.name.as("customer_name"),
      issueDate: sql<string>`${invoice.issueDate}`.as("issue_date"),
      issuedAt: invoice.issuedAt,
      updatedAt: invoice.updatedAt,
      creditOfId: invoice.creditOfId,
      grossHalere: invoice.grossHalere,
    })
    .from(invoice);
  const selected = (
    ["paid", "unpaid", "overdue"].includes(input.status)
      ? documents.leftJoin(source, eq(source.invoiceId, invoice.id))
      : documents
  )
    .where(and(matches, issued, filter))
    .as("documents");
  return {
    range: { today, from, to },
    selected,
    invoiced: from ? between(selected.issueDate, from, to) : lte(selected.issueDate, to),
    received: and(
      eq(payment.organizationId, input.organizationId),
      isNull(payment.reversedAt),
      from ? between(payment.paidOn, from, to) : lte(payment.paidOn, to)
    ),
  };
}

export const readInvoiceActivity = defineOperation({
  name: "read_invoice_activity",
  description:
    "Summarize issued documents by issue date and net receipts by payment date, including payments on older invoices. Choose a period (default year to date) or inclusive from and to dates. Use read_invoice_activity_rows with the same filters for details.",
  permission: "invoice:read",
  additionalPermissions: ["invoice:payments:read"],
  kind: "read",
  input: invoiceActivityInput,
  output: invoiceActivity,
  async run({ tx }, input) {
    const { range, selected, invoiced, received } = activityScope(tx, input);
    // Aggregate separately so multiple payments never multiply an invoice
    // and receipts on invoices from earlier periods still count.
    const billed = tx
      .select({
        count: count().as("count"),
        grossHalere: sql<string>`coalesce(sum(${selected.grossHalere}), 0)::text`.as("gross"),
      })
      .from(selected)
      .where(invoiced)
      .as("billed");
    const receipts = tx
      .select({
        paidHalere: sql<string>`coalesce(sum(${signedPayment}), 0)::text`.as("net"),
        paymentCount: sql`count(*) filter (where not ${payment.refund})`
          .mapWith(Number)
          .as("payments"),
        refundCount: sql`count(*) filter (where ${payment.refund})`.mapWith(Number).as("refunds"),
      })
      .from(payment)
      .innerJoin(selected, eq(payment.invoiceId, selected.id))
      .where(received)
      .as("receipts");
    const [summary] = await tx.select().from(billed).crossJoin(receipts);
    return { ...range, ...summary.billed, ...summary.receipts };
  },
});

export const readInvoiceActivityRows = defineOperation({
  name: "read_invoice_activity_rows",
  description:
    "List individual entries behind read_invoice_activity, newest first. Choose a period (default year to date) or inclusive from and to dates. Invoiced includes credits. Received includes refunds and excludes reversed entries. Use paymentId to distinguish payments on the same invoice.",
  permission: "invoice:read",
  additionalPermissions: ["invoice:payments:read"],
  kind: "read",
  input: invoiceActivityRowsInput,
  output: invoiceActivityRows,
  async run({ tx }, input) {
    const { range, selected, invoiced, received } = activityScope(tx, input);
    const { id, number, customerName, issueDate } = selected;
    const document = { id, number, customerName, issueDate };
    const query =
      input.kind === "invoiced"
        ? tx
            .select({
              ...document,
              type: sql<
                "invoice" | "credit"
              >`case when ${selected.creditOfId} is null then 'invoice' else 'credit' end`,
              date: issueDate,
              amountHalere: sql<string>`${selected.grossHalere}::text`,
            })
            .from(selected)
            .where(invoiced)
            // Keep same-day documents in the same order as the dashboard and invoice list.
            .orderBy(desc(issueDate), desc(selected.issuedAt), desc(selected.updatedAt), desc(id))
        : tx
            .select({
              ...document,
              type: sql<
                "payment" | "refund"
              >`case when ${payment.refund} then 'refund' else 'payment' end`,
              paymentId: payment.id,
              date: payment.paidOn,
              amountHalere: sql<string>`(${signedPayment})::text`,
            })
            .from(payment)
            .innerJoin(selected, eq(payment.invoiceId, id))
            .where(received)
            .orderBy(desc(payment.paidOn), desc(payment.createdAt), desc(payment.id));
    const rows = await query.limit(input.limit + 1).offset(input.offset);
    return {
      ...range,
      items: rows.slice(0, input.limit),
      hasMore: rows.length > input.limit,
    };
  },
});

export const listInvoices = defineOperation({
  name: "list_invoices",
  description:
    "List complete invoices and drafts including all lines and billing details. Use source and externalId to check a prior import before retrying. Prefer list_invoice_summaries for browsing and totals.",
  permission: "invoice:read",
  kind: "read",
  input: invoiceListInput,
  output: invoiceList,
  async run({ tx }, input) {
    const { counts, rows } = await invoiceResults(tx, input, invoice);
    return {
      ...counts,
      items: rows.map((entry) => ({ ...toRecord(entry.row), ...listMetadata(entry) })),
    };
  },
});

export const listInvoiceRows = defineOperation({
  ...listInvoices,
  output: invoiceRowList,
  async run({ tx }, input) {
    const { counts, rows } = await invoiceResults(tx, input, listFields);
    return {
      ...counts,
      items: rows.map((entry): InvoiceRow => {
        const { row } = entry;
        const {
          customerId,
          lockedAt: _,
          name,
          email,
          supplierName,
          vatStatus,
          original,
          grossHalere,
          firstItemName,
          ...rest
        } = row;
        return {
          ...rest,
          status: row.number === null ? "draft" : "issued",
          issueDate: row.issueDate ?? "",
          dueDate: row.dueDate ?? "",
          updatedAt: row.updatedAt.toISOString(),
          supplier: { fields: { name: supplierName, vatStatus } },
          customer: customerId ? { sourceId: customerId, fields: { name, email } } : null,
          firstItemName: firstItemName ?? undefined,
          credit: original === null ? undefined : { originalNumber: original },
          totals: { grossHalere },
          ...listMetadata(entry),
        };
      }),
    };
  },
});

export const listInvoiceSummaries = defineOperation({
  ...listInvoiceRows,
  name: "list_invoice_summaries",
  description:
    "Browse invoices and drafts with the same filters and order as list_invoices. Includes balances, the first line name and item count. Use issuedSummary for totals across all pages and read_invoice for a full document.",
  output: invoiceSummaryList,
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
