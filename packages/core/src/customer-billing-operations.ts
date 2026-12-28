import { and, between, count, desc, eq, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { customer, invoice, invoicePayment as payment } from "@cinkbot/db";
import { customerRankings, type CustomerRankings } from "./dashboard.ts";
import { directoryQuery } from "./directory.ts";
import { paymentTotals, signedPayment } from "./invoice-payment-operations.ts";
import { customerBilling, customerBillingInput, type CustomerBilling } from "./invoice.ts";
import { defineOperation, type Transaction } from "./operations.ts";
import { directorySearch } from "./search-queries.ts";
import { reportPeriod, reportRange } from "./report-period.ts";
import { pragueToday } from "./supplier-operations.ts";

function annualTotals(rows: CustomerBilling["months"]) {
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

async function history(
  tx: Transaction,
  { organizationId, customerId }: z.output<typeof customerBillingInput>,
  today: string,
  year: number
) {
  // Reuse the contact's documents for monthly figures, receipts and all-time balances.
  const documents = tx.$with("documents").as(
    tx
      .select({
        id: invoice.id,
        grossHalere: invoice.grossHalere,
        due: sql`${invoice.grossHalere} - ${invoice.creditedHalere}`.as("due"),
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
      })
      .from(invoice)
      .where(
        and(
          eq(invoice.organizationId, organizationId),
          eq(invoice.customerId, customerId),
          isNotNull(invoice.number)
        )
      )
  );
  const month = sql`extract(month from ${documents.issueDate})::int`;
  const monthly = tx
    .select({
      month: month.as("month"),
      count: count().as("count"),
      grossHalere: sql<string>`sum(${documents.grossHalere})::text`.as("grossHalere"),
    })
    .from(documents)
    .where(between(documents.issueDate, year + "-01-01", year + "-12-31"))
    .groupBy(month)
    .as("monthly");

  // Find the first day net receipts covered the current positive balance.
  // A fully credited invoice contributes no payment date.
  const running = tx
    .select({
      invoiceId: payment.invoiceId,
      paidOn: payment.paidOn,
      due: documents.due,
      amount: signedPayment.as("amount"),
      paid: sql`sum(${signedPayment}) over (
        partition by ${payment.invoiceId} order by ${payment.paidOn}
      )`.as("paid"),
    })
    .from(payment)
    .innerJoin(
      documents,
      and(eq(payment.organizationId, organizationId), eq(payment.invoiceId, documents.id))
    )
    .where(isNull(payment.reversedAt))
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
  const remaining = sql`${documents.due} - coalesce(${receipts.paid}, 0)`;
  const open = sql`${remaining} > 0`;
  const late = and(open, lt(documents.dueDate, today));
  const [summary] = await tx
    .with(documents)
    .select({
      monthly: sql<
        CustomerBilling["months"]
      >`(select coalesce(jsonb_agg(monthly), '[]'::jsonb) from ${monthly})`,
      years: sql<
        number[] | null
      >`array_agg(distinct extract(year from ${documents.issueDate})::int)`,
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
        >`round(avg(${receipts.settledOn} - ${documents.dueDate}))::int`,
      },
    })
    .from(documents)
    .leftJoin(receipts, eq(receipts.invoiceId, documents.id));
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
    const { monthly, ...summary } = await history(tx, input, today, year);
    const years = new Set(summary.years);
    years.add(currentYear);
    return {
      ...summary,
      year,
      years: [...years].sort((a, b) => a - b),
      ...annualTotals(monthly),
    };
  },
});

const rankingsInput = directoryQuery.omit({ offset: true, limit: true });
export const readCustomerRankings = defineOperation({
  name: "read_customer_rankings",
  description:
    "Rank up to five contacts each by all-time billed amount after credits and by outstanding balance. Applies list_customers search and archive filters across all pages. Excludes drafts and non-positive totals.",
  permission: "directory:read",
  additionalPermissions: ["invoice:read"],
  kind: "read",
  input: rankingsInput,
  output: customerRankings,
  async run({ tx }, input) {
    return rankCustomers(tx, input);
  },
});

export const readCustomerRankingReport = defineOperation({
  ...readCustomerRankings,
  name: "read_customer_ranking_report",
  description:
    "Rank matching contacts by billing in the selected period and by open balances across all years.",
  input: rankingsInput.extend({ period: reportPeriod }),
  output: customerRankings.extend({ today: z.iso.date() }),
  async run({ tx }, input) {
    const today = pragueToday();
    return { today, ...(await rankCustomers(tx, input, reportRange(input.period, today))) };
  },
});

async function rankCustomers(
  tx: Transaction,
  input: z.output<typeof rankingsInput>,
  range?: ReturnType<typeof reportRange>
) {
  const { where } = directorySearch(customer, input);
  const issued = and(where, isNotNull(invoice.number));
  // Keep old debts in scope, even for contacts with no invoices in the selected period.
  const billedInPeriod = range?.from
    ? between(invoice.issueDate, range.from, range.to)
    : range
      ? lte(invoice.issueDate, range.to)
      : sql`true`;
  const { source, fields } = paymentTotals(tx, input.organizationId);
  const remaining = sql`${invoice.grossHalere} - ${fields.creditedHalere} - ${fields.paidHalere}`;
  const open = sql`${remaining} > 0`;
  // Share one pass over the matching invoices. Ignore overpayments before
  // summing so that they cannot hide a different invoice's open balance.
  const contacts = tx.$with("contacts").as(
    tx
      .select({
        id: customer.id,
        name: customer.name,
        billedCount: sql`count(*) filter (where ${billedInPeriod})`
          .mapWith(Number)
          .as("billed_count"),
        billed: sql<string>`sum(${invoice.grossHalere}) filter (where ${billedInPeriod})`.as(
          "billed"
        ),
        openCount: sql`count(*) filter (where ${open})`.mapWith(Number).as("open_count"),
        due: sql<string>`sum(${remaining}) filter (where ${open})`.as("due"),
      })
      .from(customer)
      .innerJoin(
        invoice,
        and(
          eq(invoice.organizationId, customer.organizationId),
          eq(invoice.customerId, customer.id)
        )
      )
      .leftJoin(source, eq(source.invoiceId, invoice.id))
      .where(issued)
      .groupBy(customer.id, customer.name)
  );
  const top = (kind: "invoiced" | "outstanding") => {
    const billed = kind === "invoiced";
    const amount = billed ? contacts.billed : contacts.due;
    return tx
      .select({
        kind: sql<typeof kind>`${kind}::text`.as("kind"),
        id: contacts.id,
        name: contacts.name,
        count: billed ? contacts.billedCount : contacts.openCount,
        amountHalere: sql<string>`${amount}`.as("amount"),
      })
      .from(contacts)
      .where(sql`${amount} > 0`)
      .orderBy(desc(amount), contacts.id)
      .limit(5);
  };
  const ranked = top("invoiced").unionAll(top("outstanding")).as("ranked");
  const rows = await tx
    .with(contacts)
    .select()
    .from(ranked)
    .orderBy(desc(ranked.amountHalere), ranked.id);
  const result: CustomerRankings = { invoiced: [], outstanding: [] };
  for (const { kind, ...contact } of rows) result[kind].push(contact);
  return result;
}
