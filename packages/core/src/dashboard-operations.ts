import { and, asc, count, desc, eq, gte, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { customer, invoice, invoicePayment, supplierSettings as settings } from "@cinkbot/db";
import {
  dashboard,
  overview,
  sumDashboardPeriods,
  type Dashboard,
  type DashboardInvoice,
  type DashboardPeriod,
} from "./dashboard.ts";
import { paymentTotals, signedPayment } from "./invoice-payment-operations.ts";
import { businessInput, defineOperation, type Transaction } from "./operations.ts";
import { readLists } from "./read-lists.ts";
import {
  reportRange,
  reportWindowError,
  reportWindowFields,
  resolveReportWindow,
  validReportWindow,
} from "./report-period.ts";
import { missingSupplierFields, supplierSettings } from "./supplier.ts";
import { pragueToday, supplierForYear } from "./supplier-operations.ts";

const customerName = sql<string>`${invoice.customer} -> 'fields' ->> 'name'`;

type Range = ReturnType<typeof reportRange>;
const formats = { day: sql`'YYYY-MM-DD'`, month: sql`'YYYY-MM'`, year: sql`'YYYY'` };
type Unit = keyof typeof formats;

function reportUnit(period: Dashboard["period"], range: Range): Unit {
  if (period === "custom" && range.from) {
    const days = (Date.parse(range.to) - Date.parse(range.from)) / 86400000 + 1;
    return days <= 31 ? "day" : days <= 366 * 2 ? "month" : "year";
  }
  if (period === "month" || period === "previousMonth") return "day";
  if (period === "all" || period === "fiveYears") return "year";
  return "month";
}

function issuedIn({ from, to }: Range) {
  return and(from ? gte(invoice.issueDate, from) : undefined, lte(invoice.issueDate, to));
}

async function activity(tx: Transaction, organizationId: string, range: Range, unit: Unit) {
  const issued = sql<string>`to_char(${invoice.issueDate}, ${formats[unit]})`;
  const invoices = tx
    .select({
      period: issued,
      payment: sql<boolean>`false`,
      count: count(),
      refunds: sql<number>`0`,
      amount: sql<string>`sum(${invoice.grossHalere})::text`,
    })
    .from(invoice)
    .where(
      and(eq(invoice.organizationId, organizationId), isNotNull(invoice.number), issuedIn(range))
    )
    .groupBy(issued);

  // The invoice can predate the entire chart. Restrict only the payment date.
  const paid = sql<string>`to_char(${invoicePayment.paidOn}, ${formats[unit]})`;
  const payments = tx
    .select({
      period: paid,
      payment: sql<boolean>`true`,
      count: count(),
      refunds: sql<number>`(count(*) filter (where ${invoicePayment.refund}))::int`,
      amount: sql<string>`sum(${signedPayment})::text`,
    })
    .from(invoicePayment)
    .innerJoin(
      invoice,
      and(
        eq(invoice.organizationId, invoicePayment.organizationId),
        eq(invoice.id, invoicePayment.invoiceId)
      )
    )
    .where(
      and(
        eq(invoicePayment.organizationId, organizationId),
        isNotNull(invoice.number),
        isNull(invoicePayment.reversedAt),
        range.from ? gte(invoicePayment.paidOn, range.from) : undefined,
        lte(invoicePayment.paidOn, range.to)
      )
    )
    .groupBy(paid);
  return invoices.unionAll(payments);
}

// An open range starts in the first year with either an invoice or a receipt.
// The calendar is already in Prague dates. Advance in UTC to avoid DST gaps.
function series(range: Range, unit: Unit, groups: Awaited<ReturnType<typeof activity>>) {
  const from =
    range.from ??
    groups.reduce((first, row) => (row.period < first ? row.period : first), range.to.slice(0, 4)) +
      "-01-01";
  const date = new Date(from);
  const end = new Date(range.to);
  const width = { day: 10, month: 7, year: 4 }[unit];
  const periods = new Map<string, DashboardPeriod>();
  if (unit !== "day") date.setUTCDate(1);
  if (unit === "year") date.setUTCMonth(0);
  while (date <= end) {
    const period = date.toISOString().slice(0, width);
    periods.set(period, {
      period,
      invoicedHalere: "0",
      receivedHalere: "0",
      invoiceCount: 0,
      paymentCount: 0,
    });
    if (unit === "day") date.setUTCDate(date.getUTCDate() + 1);
    else date.setUTCMonth(date.getUTCMonth() + (unit === "year" ? 12 : 1));
  }
  // The public dashboard rolls the same monthly aggregates up into years.
  // Keep the addition exact even above the safe integer range.
  for (const row of groups) {
    const bucket = periods.get(row.period.slice(0, width));
    if (!bucket) continue;
    const countKey = row.payment ? "paymentCount" : "invoiceCount";
    const amountKey = row.payment ? "receivedHalere" : "invoicedHalere";
    bucket[countKey] += row.count;
    bucket[amountKey] = String(BigInt(bucket[amountKey]) + BigInt(row.amount));
  }
  return [...periods.values()];
}

async function balances(tx: Transaction, organizationId: string, today: string) {
  const { source, fields } = paymentTotals(tx, organizationId);
  // Share the payment aggregation across the counts and all three short lists.
  const documents = tx.$with("documents").as(
    tx
      .select({
        id: invoice.id,
        number: invoice.number,
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
        issuedAt: invoice.issuedAt,
        updatedAt: invoice.updatedAt,
        creditOfId: invoice.creditOfId,
        grossHalere: invoice.grossHalere,
        paidHalere: fields.paidHalere.as("paidHalere"),
        remaining: sql`${invoice.grossHalere} - ${fields.creditedHalere} - ${fields.paidHalere}`.as(
          "remaining"
        ),
      })
      .from(invoice)
      .leftJoin(source, eq(source.invoiceId, invoice.id))
      .where(eq(invoice.organizationId, organizationId))
  );
  const { remaining } = documents;
  const issued = isNotNull(documents.number);
  const open = and(issued, sql`${remaining} > 0`);
  const late = and(open, lt(documents.dueDate, today));
  const overpaid = and(issued, isNull(documents.creditOfId), sql`${remaining} < 0`);

  // Read the billed name only for the documents that make the cut. The same
  // invoice ID may exist in another profile.
  const name = tx
    .select({ customerName })
    .from(invoice)
    .where(and(eq(invoice.organizationId, organizationId), eq(invoice.id, documents.id)));
  const identity = {
    id: documents.id,
    number: documents.number,
    customerName: sql`${name}`.as("customerName"),
  };
  const details = {
    ...identity,
    issueDate: sql`${documents.issueDate}`.as("issueDate"),
    dueDate: sql`${documents.dueDate}`.as("dueDate"),
    grossHalere: sql`${documents.grossHalere}`.as("grossHalere"),
    paidHalere: documents.paidHalere,
    outstandingHalere: sql`greatest(${remaining}, 0)`.as("outstandingHalere"),
  };
  const due = tx
    .select(details)
    .from(documents)
    .where(open)
    .orderBy(asc(documents.dueDate), asc(documents.issuedAt), asc(documents.id))
    .limit(4)
    .as("due");
  const recent = tx
    .select(details)
    .from(documents)
    .where(issued)
    // Match the unfiltered invoice list sorted by issue date, including its tie-breakers.
    .orderBy(
      desc(documents.issueDate),
      desc(documents.issuedAt),
      desc(documents.updatedAt),
      desc(documents.id)
    )
    .limit(5)
    .as("recent");
  const items = tx
    .select({ ...identity, overpaidHalere: sql`-${remaining}`.as("overpaidHalere") })
    .from(documents)
    .where(overpaid)
    .orderBy(asc(documents.issueDate), asc(documents.issuedAt), asc(documents.id))
    .limit(4)
    .as("items");
  type Overpayments = NonNullable<Dashboard["overpayments"]>;
  const [summary] = await tx
    .with(documents)
    .select({
      draftCount: sql`count(*) filter (where ${documents.number} is null)`.mapWith(Number),
      due: sql<DashboardInvoice[]>`(select coalesce(json_agg(due), '[]'::json) from ${due})`,
      recent: sql<
        DashboardInvoice[]
      >`(select coalesce(json_agg(recent), '[]'::json) from ${recent})`,
      outstanding: {
        count: sql`count(*) filter (where ${open})`.mapWith(Number),
        amountHalere: sql<string>`coalesce(sum(${remaining}) filter (where ${open}), 0)::text`,
      },
      overpayments: {
        count: sql`count(*) filter (where ${overpaid})`.mapWith(Number),
        amountHalere: sql<string>`coalesce(sum(-(${remaining})) filter (where ${overpaid}), 0)::text`,
        items: sql<
          Overpayments["items"]
        >`(select coalesce(json_agg(items), '[]'::json) from ${items})`,
      },
      overdue: {
        count: sql`count(*) filter (where ${late})`.mapWith(Number),
        amountHalere: sql<string>`coalesce(sum(${remaining}) filter (where ${late}), 0)::text`,
        oldestDueDate: sql<string | null>`(min(${documents.dueDate}) filter (where ${late}))::text`,
      },
    })
    .from(documents);
  const { overpayments, ...totals } = summary;
  return overpayments.count ? summary : totals;
}

async function customers(tx: Transaction, organizationId: string, today: string, range: Range) {
  const issued = and(eq(invoice.organizationId, organizationId), isNotNull(invoice.number));
  // Window totals include every invoice. DISTINCT ON then retains only the
  // latest billed identity for each customer, independent of directory edits.
  const newest = [
    invoice.customerId,
    desc(isNull(invoice.creditOfId)),
    desc(invoice.issueDate),
    desc(invoice.issuedAt),
    desc(invoice.id),
  ];
  const billed = tx
    .selectDistinctOn([invoice.customerId], {
      id: sql<string>`${invoice.customerId}`.as("customer_id"),
      name: customerName.as("customer_name"),
      count: sql`count(*) over (partition by ${invoice.customerId})`
        .mapWith(Number)
        .as("invoice_count"),
      amount: sql<string>`sum(${invoice.grossHalere}) over (partition by ${invoice.customerId})`.as(
        "total_halere"
      ),
    })
    .from(invoice)
    .where(and(issued, issuedIn(range)))
    .orderBy(...newest)
    .as("billed");
  const top = tx
    .select({
      id: sql<string>`${billed.id}`.as("id"),
      name: sql<string>`${billed.name}`.as("name"),
      count: sql<number>`${billed.count}`.as("count"),
      // Keep the text projection distinct from the numeric ORDER BY column.
      amountHalere: sql<string>`${billed.amount}::text`.as("amountHalere"),
      customerCount: sql<number>`count(*) over ()`.as("customerCount"),
    })
    .from(billed)
    .orderBy(desc(billed.amount), asc(billed.id))
    .limit(5);

  const last = tx
    .selectDistinctOn([invoice.customerId], {
      id: invoice.customerId,
      name: customerName.as("customer_name"),
      date: invoice.issueDate,
    })
    .from(invoice)
    .where(and(issued, isNull(invoice.creditOfId)))
    .orderBy(...newest)
    .as("last_invoice");
  const inactive = tx
    .select({
      id: customer.id,
      name: sql<string>`${last.name}`.as("name"),
      lastIssueDate: sql<string>`${last.date}::text`.as("lastIssueDate"),
    })
    .from(last)
    .innerJoin(customer, and(eq(customer.id, last.id), eq(customer.organizationId, organizationId)))
    .where(and(eq(customer.archived, false), lt(last.date, sql`${today}::date - 60`)))
    .orderBy(asc(last.date), asc(customer.id))
    .limit(4);
  const { ranked, inactiveCustomers } = await readLists(tx, {
    ranked: top,
    inactiveCustomers: inactive,
  });
  return {
    customerCount: ranked[0]?.customerCount ?? 0,
    topCustomers: ranked.map(({ customerCount: _, ...customer }) => customer),
    inactiveCustomers,
  };
}

const dashboardInput = businessInput
  .extend(reportWindowFields)
  .refine(validReportWindow, reportWindowError);

// The UI and the public dashboard use the same selected period. The public
// response also keeps its original, fixed month and year arrays for clients.
async function report(
  tx: Transaction,
  today: string,
  input: z.output<typeof dashboardInput>,
  calendar?: Awaited<ReturnType<typeof activity>>
) {
  const { organizationId } = input;
  const period: Dashboard["period"] = input.from ? "custom" : (input.period ?? "year");
  const range = resolveReportWindow(input, today);
  const unit = reportUnit(period, range);
  const groups =
    period === "year" && calendar
      ? calendar.filter((row) => row.period.startsWith(today.slice(0, 4)))
      : await activity(tx, organizationId, range, unit);
  const rows = series(range, unit, groups);
  const refundCount = groups.reduce((sum, group) => sum + group.refunds, 0);
  const total = sumDashboardPeriods(rows);
  return {
    today,
    period,
    ...range,
    rows,
    refundCount,
    totals: {
      count: total.invoiceCount,
      grossHalere: total.invoicedHalere,
      paidHalere: total.receivedHalere,
      paymentCount: total.paymentCount - refundCount,
      refundCount,
    },
    ...(await balances(tx, organizationId, today)),
    ...(await customers(tx, organizationId, today, range)),
  };
}

export const readDashboard = defineOperation({
  name: "read_dashboard",
  description:
    "Read dashboard totals, rows and top customers for a period (default year to date) or inclusive from/to dates in Prague. Invoices less credits use issue dates. Receipts less refunds use payment dates and exclude reversals. Balances and recent documents span all years. Amounts are in haléře.",
  permission: "dashboard:read",
  kind: "read",
  input: dashboardInput,
  output: dashboard,
  async run({ tx }, input) {
    const { organizationId } = input;
    const today = pragueToday();
    const year = today.slice(0, 4);
    const annual = { from: year + "-01-01", to: year + "-12-31" };
    const history = reportRange("fiveYears", today);
    const groups = await activity(tx, organizationId, history, "month");
    return {
      ...(await report(tx, today, input, groups)),
      months: series(annual, "month", groups),
      years: series(history, "year", groups),
    };
  },
});

// Only the owner's setup panel displays supplier fields and the next number.
// Keep these out of the dashboard API and skip numbering on a populated profile.
async function setup(
  { tx, business }: Parameters<typeof readDashboard.run>[0],
  { recent, today }: Pick<Dashboard, "recent" | "today">
) {
  if (business.role !== "owner") return null;
  const [row] = await tx.select().from(settings).where(eq(settings.organizationId, business.id));
  if (recent.length && row && !missingSupplierFields({ ...row, name: business.name }).length)
    return null;
  const year = Number(today.slice(0, 4));
  const { supplier } = await supplierForYear(tx, business, year, true, row ?? null);
  return supplier;
}

export const readOwnerDashboard = defineOperation({
  name: "read_owner_dashboard",
  description: "Read the owner's dashboard and any setup information it needs.",
  permission: "dashboard:read",
  additionalPermissions: ["supplier:manage"],
  kind: "read",
  input: businessInput,
  output: z.strictObject({ dashboard, settings: supplierSettings.nullable() }),
  async run(context, input) {
    const dashboard = await readDashboard.run(context, input);
    return { dashboard, settings: await setup(context, dashboard) };
  },
});

export const readOverview = defineOperation({
  name: "read_overview",
  description:
    "Read the selected period's activity and customer rankings alongside the current balances.",
  permission: "dashboard:read",
  // Only UI sessions have business:read. A delegated owner's dashboard scope
  // must never grant access to supplier setup, including through WebMCP.
  additionalPermissions: ["business:read"],
  kind: "read",
  input: dashboardInput,
  output: z.strictObject({ dashboard: overview, settings: supplierSettings.nullable() }),
  async run(context, input) {
    const dashboard = await report(context.tx, pragueToday(), input);
    return { dashboard, settings: await setup(context, dashboard) };
  },
});
