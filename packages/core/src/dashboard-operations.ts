import { and, asc, count, desc, eq, gte, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { customer, invoice, invoicePayment, supplierSettings as settings } from "@cinkbot/db";
import {
  dashboard,
  type Dashboard,
  type DashboardInvoice,
  type DashboardPeriod,
} from "./dashboard.ts";
import { paymentTotals, signedPayment } from "./invoice-payment-operations.ts";
import { businessInput, defineOperation, type Transaction } from "./operations.ts";
import { readLists } from "./read-lists.ts";
import { missingSupplierFields, supplierSettings } from "./supplier.ts";
import { pragueToday, supplierForYear } from "./supplier-operations.ts";

const customerName = sql<string>`${invoice.customer} -> 'fields' ->> 'name'`;

function emptyPeriod(period: string): DashboardPeriod {
  return { period, invoicedHalere: "0", receivedHalere: "0", invoiceCount: 0, paymentCount: 0 };
}

async function activity(tx: Transaction, organizationId: string, today: string) {
  const year = Number(today.slice(0, 4));
  const years = Array.from({ length: 5 }, (_, i) => emptyPeriod(String(year - 4 + i)));
  const months = Array.from({ length: 12 }, (_, i) =>
    emptyPeriod(year + "-" + String(i + 1).padStart(2, "0"))
  );
  const first = years[0].period + "-01-01";
  const issueMonth = sql<string>`to_char(${invoice.issueDate}, 'YYYY-MM')`;
  const invoices = tx
    .select({
      period: issueMonth,
      payment: sql<boolean>`false`,
      count: count(),
      amount: sql<string>`sum(${invoice.grossHalere})::text`,
    })
    .from(invoice)
    .where(
      and(
        eq(invoice.organizationId, organizationId),
        isNotNull(invoice.number),
        gte(invoice.issueDate, first),
        lt(invoice.issueDate, year + 1 + "-01-01")
      )
    )
    .groupBy(issueMonth);

  // The invoice can predate the entire chart. Restrict only the payment date.
  const paidMonth = sql<string>`to_char(${invoicePayment.paidOn}, 'YYYY-MM')`;
  const payments = tx
    .select({
      period: paidMonth,
      payment: sql<boolean>`true`,
      count: count(),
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
        gte(invoicePayment.paidOn, first),
        lte(invoicePayment.paidOn, today)
      )
    )
    .groupBy(paidMonth);

  // At most 60 rows per series. Keep aggregates exact even when the sum
  // of individually safe amounts exceeds the safe integer range.
  const periods = new Map([...years, ...months].map((row) => [row.period, row]));
  for (const row of await invoices.unionAll(payments)) {
    const countKey = row.payment ? "paymentCount" : "invoiceCount";
    const amountKey = row.payment ? "receivedHalere" : "invoicedHalere";
    for (const key of [row.period.slice(0, 4), row.period]) {
      const bucket = periods.get(key);
      if (!bucket) continue;
      bucket[countKey] += row.count;
      bucket[amountKey] = String(BigInt(bucket[amountKey]) + BigInt(row.amount));
    }
  }
  return { months, years };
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
        creditOfId: invoice.creditOfId,
        grossHalere: invoice.grossHalere,
        paidHalere: fields.paidHalere.as("paidHalere"),
        remaining: sql`${invoice.grossHalere} - ${fields.creditedHalere} - ${fields.paidHalere}`.as(
          "remaining"
        ),
        // Import time belongs in the audit trail, not above today's new documents.
        recentAt: sql`case when ${invoice.importSource} is null then ${invoice.issuedAt}
          else ${invoice.issueDate}::timestamp at time zone 'Europe/Prague' end`.as("recent_at"),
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
    .orderBy(desc(documents.recentAt), desc(documents.id))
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

async function customers(tx: Transaction, organizationId: string, today: string) {
  const issued = and(eq(invoice.organizationId, organizationId), isNotNull(invoice.number));
  const year = Number(today.slice(0, 4));
  // Window totals include every invoice. DISTINCT ON then retains only the
  // latest billed identity for each customer, independent of directory edits.
  const newest = [
    invoice.customerId,
    desc(isNull(invoice.creditOfId)),
    desc(invoice.issueDate),
    desc(invoice.issuedAt),
    desc(invoice.id),
  ];
  const annual = tx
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
    .where(
      and(
        issued,
        gte(invoice.issueDate, year + "-01-01"),
        lt(invoice.issueDate, year + 1 + "-01-01")
      )
    )
    .orderBy(...newest)
    .as("annual");
  const top = tx
    .select({
      id: sql<string>`${annual.id}`.as("id"),
      name: sql<string>`${annual.name}`.as("name"),
      count: sql<number>`${annual.count}`.as("count"),
      // Keep the text projection distinct from the numeric ORDER BY column.
      amountHalere: sql<string>`${annual.amount}::text`.as("amountHalere"),
      customerCount: sql<number>`count(*) over ()`.as("customerCount"),
    })
    .from(annual)
    .orderBy(desc(annual.amount), asc(annual.id))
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

export const readDashboard = defineOperation({
  name: "read_dashboard",
  description:
    "Read a billing profile’s dashboard. Invoices less credit notes use issue dates. Receipts less refunds use payment dates and exclude reversals. Balances span all years. Dates use Prague time and amounts are in haléře.",
  permission: "dashboard:read",
  kind: "read",
  input: businessInput,
  output: dashboard,
  async run({ tx }, { organizationId }) {
    const today = pragueToday();
    return {
      today,
      ...(await activity(tx, organizationId, today)),
      ...(await balances(tx, organizationId, today)),
      ...(await customers(tx, organizationId, today)),
    };
  },
});

// Only the owner's setup panel displays supplier fields and the next number.
// Keep these out of the dashboard API and skip numbering on a populated profile.
export const readOwnerDashboard = defineOperation({
  name: "read_owner_dashboard",
  description: "Read the owner's dashboard and any setup information it needs.",
  permission: "dashboard:read",
  additionalPermissions: ["supplier:manage"],
  kind: "read",
  input: businessInput,
  output: z.strictObject({ dashboard, settings: supplierSettings.nullable() }),
  async run(context, input) {
    const { tx, business } = context;
    const dashboard = await readDashboard.run(context, input);
    const [row] = await tx.select().from(settings).where(eq(settings.organizationId, business.id));
    if (
      dashboard.recent.length &&
      row &&
      !missingSupplierFields({ ...row, name: business.name }).length
    )
      return { dashboard, settings: null };
    const year = Number(dashboard.today.slice(0, 4));
    const { supplier } = await supplierForYear(tx, business, year, true, row ?? null);
    return { dashboard, settings: supplier };
  },
});
