import { and, between, count, eq, isNotNull, isNull, lt, sql, type SQL } from "drizzle-orm";
import { invoice, invoicePayment as payment } from "@cinkbot/db";
import { customerBilling, customerBillingInput } from "./invoice.ts";
import { defineOperation, type Transaction } from "./operations.ts";
import { pragueToday } from "./supplier-operations.ts";

async function annualTotals(tx: Transaction, issued: SQL, year: number) {
  const month = sql`extract(month from ${invoice.issueDate})`.mapWith(Number);
  const rows = await tx
    .select({
      month,
      count: count(),
      grossHalere: sql<string>`sum(${invoice.grossHalere})::text`,
    })
    .from(invoice)
    .where(and(issued, between(invoice.issueDate, year + "-01-01", year + "-12-31")))
    .groupBy(month);

  const months = Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    count: 0,
    grossHalere: "0",
  }));
  let total = 0n;
  let invoiceCount = 0;
  for (const row of rows) {
    months[row.month - 1] = row;
    invoiceCount += row.count;
    total += BigInt(row.grossHalere);
  }
  return { months, issued: { count: invoiceCount, grossHalere: String(total) } };
}

async function history(tx: Transaction, issued: SQL, today: string) {
  // A correction may reduce the invoice below the sum of its payments. Find
  // the first day receipts covered the current total, even for an overpayment.
  const running = tx
    .select({
      invoiceId: payment.invoiceId,
      paidOn: payment.paidOn,
      gross: invoice.grossHalere,
      paid: sql`sum(${payment.amountHalere}) over (
        partition by ${payment.invoiceId} order by ${payment.paidOn}
      )`.as("paid"),
    })
    .from(payment)
    .innerJoin(
      invoice,
      and(eq(payment.organizationId, invoice.organizationId), eq(payment.invoiceId, invoice.id))
    )
    .where(and(issued, isNull(payment.reversedAt)))
    .as("running");
  const receipts = tx
    .select({
      invoiceId: running.invoiceId,
      paid: sql`max(${running.paid})`.as("paid"),
      settledOn:
        sql`min(${running.paidOn}) filter (where ${running.paid} >= ${running.gross} and ${running.gross} > 0)`.as(
          "settled_on"
        ),
    })
    .from(running)
    .groupBy(running.invoiceId)
    .as("receipts");
  const remaining = sql`${invoice.grossHalere} - coalesce(${receipts.paid}, 0)`;
  const open = sql`${remaining} > 0`;
  const late = and(open, lt(invoice.dueDate, today));
  const [summary] = await tx
    .select({
      years: sql<number[] | null>`array_agg(distinct extract(year from ${invoice.issueDate})::int)`,
      outstanding: {
        count: sql`count(*) filter (where ${open})`.mapWith(Number),
        amountHalere: sql<string>`coalesce(sum(${remaining}) filter (where ${open}), 0)::text`,
      },
      overdue: {
        count: sql`count(*) filter (where ${late})`.mapWith(Number),
        amountHalere: sql<string>`coalesce(sum(${remaining}) filter (where ${late}), 0)::text`,
      },
      paymentTiming: {
        count: count(receipts.settledOn),
        averageDays: sql<
          number | null
        >`round(avg(${receipts.settledOn} - ${invoice.dueDate}))::int`,
      },
    })
    .from(invoice)
    .leftJoin(receipts, eq(receipts.invoiceId, invoice.id))
    .where(issued);
  return summary;
}

export const readCustomerBilling = defineOperation({
  name: "read_customer_billing",
  description:
    "Read issued amounts by month for one contact and year. Balances and average payment timing span all years. Drafts and reversed payments are excluded.",
  permission: "invoice:read",
  kind: "read",
  input: customerBillingInput,
  output: customerBilling,
  async run({ tx }, input) {
    const today = pragueToday();
    const currentYear = Number(today.slice(0, 4));
    const year = input.year ?? currentYear;
    // Invoice readers need no directory access. An unknown ID and a contact
    // without issued invoices both return an empty calendar.
    const issued = and(
      eq(invoice.organizationId, input.organizationId),
      eq(invoice.customerId, input.customerId),
      isNotNull(invoice.number)
    )!;
    const summary = await history(tx, issued, today);
    const years = new Set(summary.years);
    years.add(currentYear);
    return {
      ...summary,
      year,
      years: [...years].sort((a, b) => a - b),
      ...(await annualTotals(tx, issued, year)),
    };
  },
});
