import { and, between, count, desc, eq, isNotNull, isNull, lt, sql, type SQL } from "drizzle-orm";
import { customer, invoice, invoicePayment as payment } from "@cinkbot/db";
import { customerRankings } from "./dashboard.ts";
import { directoryQuery } from "./directory.ts";
import { paymentTotals, signedPayment } from "./invoice-payment-operations.ts";
import { customerBilling, customerBillingInput } from "./invoice.ts";
import { defineOperation, type Transaction } from "./operations.ts";
import { directorySearch } from "./search-queries.ts";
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
  // Find the first day net receipts covered the current positive balance.
  // A fully credited invoice contributes no payment date.
  const running = tx
    .select({
      invoiceId: payment.invoiceId,
      paidOn: payment.paidOn,
      due: sql`${invoice.grossHalere} - ${invoice.creditedHalere}`.as("due"),
      amount: signedPayment.as("amount"),
      paid: sql`sum(${signedPayment}) over (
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
      paid: sql`sum(${running.amount})`.as("paid"),
      settledOn: sql`case when sum(${running.amount}) >= max(${running.due})
        then min(${running.paidOn}) filter (where ${running.paid} >= ${running.due} and ${running.due} > 0)
      end`.as("settled_on"),
    })
    .from(running)
    .groupBy(running.invoiceId)
    .as("receipts");
  const remaining = sql`${invoice.grossHalere} - ${invoice.creditedHalere} - coalesce(${receipts.paid}, 0)`;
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
    "Read invoices less credit notes by issue month for one contact and year. Balances and average payment timing span all years and account for refunds. Drafts and reversed payments are excluded.",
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

export const readCustomerRankings = defineOperation({
  name: "read_customer_rankings",
  description:
    "Rank up to five contacts each by all-time billed amount after credits and by outstanding balance. Applies list_customers search and archive filters across all pages. Excludes drafts and non-positive totals.",
  permission: "directory:read",
  additionalPermissions: ["invoice:read"],
  kind: "read",
  input: directoryQuery.omit({ offset: true, limit: true }),
  output: customerRankings,
  async run({ tx }, input) {
    const { where } = directorySearch(customer, input);
    const issued = and(where, isNotNull(invoice.number));
    const { source, fields } = paymentTotals(tx, input.organizationId);
    const remaining = sql`${invoice.grossHalere} - ${fields.creditedHalere} - ${fields.paidHalere}`;
    const billed = sql`sum(${invoice.grossHalere})`;
    const due = sql`sum(${remaining})`;
    // Keep the numeric ORDER BY independent of the exact string sent to the client.
    const contacts = (total: SQL) =>
      tx
        .select({
          id: customer.id,
          name: customer.name,
          count: count(),
          amountHalere: sql<string>`${total}::text`,
        })
        .from(customer)
        .innerJoin(
          invoice,
          and(
            eq(invoice.organizationId, customer.organizationId),
            eq(invoice.customerId, customer.id)
          )
        );
    const invoiced = await contacts(billed)
      .where(issued)
      .groupBy(customer.id, customer.name)
      .having(sql`${billed} > 0`)
      .orderBy(desc(billed), customer.id)
      .limit(5);
    // Filter per invoice first so an overpayment cannot mask another open invoice.
    const outstanding = await contacts(due)
      .leftJoin(source, eq(source.invoiceId, invoice.id))
      .where(and(issued, sql`${remaining} > 0`))
      .groupBy(customer.id, customer.name)
      .orderBy(desc(due), customer.id)
      .limit(5);
    return { invoiced, outstanding };
  },
});
