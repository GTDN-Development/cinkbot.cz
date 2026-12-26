import { and, asc, count, desc, eq, gte, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { customer, invoice, invoicePayment } from "@cinkbot/db";
import { dashboard, type DashboardPeriod } from "./dashboard.ts";
import { paymentTotals, signedPayment } from "./invoice-payment-operations.ts";
import { businessInput, defineOperation, type Transaction } from "./operations.ts";
import { pragueToday } from "./supplier-operations.ts";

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
  const invoices = await tx
    .select({
      period: issueMonth,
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
  const payments = await tx
    .select({
      period: paidMonth,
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

  // Each query returns at most 60 rows. Keep aggregate amounts exact even if
  // several individually safe amounts exceed the safe integer range together.
  const periods = new Map([...years, ...months].map((row) => [row.period, row]));
  for (const row of invoices) {
    for (const key of [row.period.slice(0, 4), row.period]) {
      const bucket = periods.get(key);
      if (!bucket) continue;
      bucket.invoiceCount += row.count;
      bucket.invoicedHalere = String(BigInt(bucket.invoicedHalere) + BigInt(row.amount));
    }
  }
  for (const row of payments) {
    for (const key of [row.period.slice(0, 4), row.period]) {
      const bucket = periods.get(key);
      if (!bucket) continue;
      bucket.paymentCount += row.count;
      bucket.receivedHalere = String(BigInt(bucket.receivedHalere) + BigInt(row.amount));
    }
  }
  return { months, years };
}

async function balances(tx: Transaction, organizationId: string, today: string) {
  const profile = eq(invoice.organizationId, organizationId);
  const { source, fields } = paymentTotals(tx, organizationId);
  const remaining = sql`${invoice.grossHalere} - ${fields.creditedHalere} - ${fields.paidHalere}`;
  const issued = isNotNull(invoice.number);
  const open = and(issued, sql`${remaining} > 0`);
  const late = and(open, lt(invoice.dueDate, today));
  const overpaid = and(issued, isNull(invoice.creditOfId), sql`${remaining} < 0`);
  const [summary] = await tx
    .select({
      draftCount: sql`count(*) filter (where ${invoice.number} is null)`.mapWith(Number),
      outstanding: {
        count: sql`count(*) filter (where ${open})`.mapWith(Number),
        amountHalere: sql<string>`coalesce(sum(${remaining}) filter (where ${open}), 0)::text`,
      },
      overpayments: {
        count: sql`count(*) filter (where ${overpaid})`.mapWith(Number),
        amountHalere: sql<string>`coalesce(sum(-(${remaining})) filter (where ${overpaid}), 0)::text`,
      },
      overdue: {
        count: sql`count(*) filter (where ${late})`.mapWith(Number),
        amountHalere: sql<string>`coalesce(sum(${remaining}) filter (where ${late}), 0)::text`,
        oldestDueDate: sql<string | null>`(min(${invoice.dueDate}) filter (where ${late}))::text`,
      },
    })
    .from(invoice)
    .leftJoin(source, eq(source.invoiceId, invoice.id))
    .where(profile);

  function documents() {
    return tx
      .select({
        id: invoice.id,
        number: sql<string>`${invoice.number}`,
        customerName,
        issueDate: sql<string>`${invoice.issueDate}::text`,
        dueDate: sql<string>`${invoice.dueDate}::text`,
        grossHalere: invoice.grossHalere,
        paidHalere: fields.paidHalere,
        outstandingHalere: sql`greatest(${remaining}, 0)`.mapWith(Number),
      })
      .from(invoice)
      .leftJoin(source, eq(source.invoiceId, invoice.id));
  }
  const due = await documents()
    .where(and(profile, open))
    .orderBy(asc(invoice.dueDate), asc(invoice.issuedAt), asc(invoice.id))
    .limit(4);
  const recent = await documents()
    .where(and(profile, issued))
    // Import time belongs in the audit trail, not above today's new documents.
    .orderBy(
      desc(sql`case when ${invoice.importSource} is null then ${invoice.issuedAt}
      else ${invoice.issueDate}::timestamp at time zone 'Europe/Prague' end`),
      desc(invoice.id)
    )
    .limit(5);
  const { overpayments, ...balances } = summary;
  if (!overpayments.count) return { ...balances, due, recent };
  const items = await tx
    .select({
      id: invoice.id,
      number: sql<string>`${invoice.number}`,
      customerName,
      overpaidHalere: sql`-(${remaining})`.mapWith(Number),
    })
    .from(invoice)
    .leftJoin(source, eq(source.invoiceId, invoice.id))
    .where(and(profile, overpaid))
    .orderBy(asc(invoice.issueDate), asc(invoice.issuedAt), asc(invoice.id))
    .limit(4);
  return { ...balances, due, recent, overpayments: { ...overpayments, items } };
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
  const ranked = await tx
    .select({
      id: annual.id,
      name: annual.name,
      count: annual.count,
      // Keep the text projection distinct from the numeric ORDER BY column.
      amountHalere: sql<string>`${annual.amount}::text`.as("amount_text"),
      customerCount: sql`count(*) over ()`.mapWith(Number),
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
  const inactiveCustomers = await tx
    .select({
      id: customer.id,
      name: last.name,
      lastIssueDate: sql<string>`${last.date}::text`,
    })
    .from(last)
    .innerJoin(customer, and(eq(customer.id, last.id), eq(customer.organizationId, organizationId)))
    .where(and(eq(customer.archived, false), lt(last.date, sql`${today}::date - 60`)))
    .orderBy(asc(last.date), asc(customer.id))
    .limit(4);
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
