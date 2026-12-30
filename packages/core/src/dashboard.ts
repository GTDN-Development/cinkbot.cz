import { z } from "zod";
import { invoiceActivity } from "./invoice.ts";
import { reportPeriod } from "./report-period.ts";

const count = z.int().nonnegative();
const amount = z
  .string()
  .regex(/^(0|[1-9]\d*)$/)
  .describe("Total in whole haléře as a decimal string.");
const signedAmount = z
  .string()
  .regex(/^(0|-?[1-9]\d*)$/)
  .describe("Net total in whole haléře as a signed decimal string.");
const balance = z.strictObject({ count, amountHalere: amount });
const customer = z.strictObject({ id: z.uuid(), name: z.string() });
const ranking = z.array(customer.extend({ count, amountHalere: signedAmount })).max(5);

export const customerRankings = z.strictObject({
  invoiced: ranking.describe(
    "Current directory names ranked by positive net billing after credits."
  ),
  outstanding: ranking.describe("Open invoices by total remaining balance, including overdue."),
});
export type CustomerRankings = z.output<typeof customerRankings>;

export const dashboardPeriod = z.strictObject({
  period: z.string().regex(/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/),
  invoicedHalere: signedAmount,
  receivedHalere: signedAmount,
  invoiceCount: count.describe("Issued invoices and credit notes."),
  paymentCount: count.describe("Unreversed payments and refunds."),
});
export type DashboardPeriod = z.output<typeof dashboardPeriod>;

export const dashboardInvoice = z.strictObject({
  id: z.uuid(),
  number: z.string(),
  customerName: z.string(),
  issueDate: z.iso.date(),
  dueDate: z.iso.date(),
  grossHalere: z.int(),
  paidHalere: z.int().nonnegative(),
  outstandingHalere: z.int().nonnegative(),
});
export type DashboardInvoice = z.output<typeof dashboardInvoice>;

export const overview = z.strictObject({
  today: invoiceActivity.shape.today,
  period: reportPeriod.or(z.literal("custom")),
  from: invoiceActivity.shape.from,
  to: invoiceActivity.shape.to,
  rows: z
    .array(
      dashboardPeriod.extend({ period: z.union([dashboardPeriod.shape.period, z.iso.date()]) })
    )
    .describe("Selected period in ascending daily, monthly or yearly buckets."),
  totals: invoiceActivity.omit({ today: true, from: true, to: true }),
  refundCount: count.describe(
    "Refunds included in rows[].paymentCount and reported separately in totals."
  ),
  draftCount: count,
  outstanding: balance.describe("Unpaid balances across all years, excluding overpayments."),
  overdue: balance.extend({ oldestDueDate: z.iso.date().nullable() }),
  customerCount: count.describe(
    "Distinct customers invoiced in the selected period, including archived customers."
  ),
  topCustomers: ranking.describe(
    "Billed names across active and archived contacts, including zero and negative net amounts."
  ),
  due: z.array(dashboardInvoice).max(4),
  overpayments: balance
    .extend({
      items: z
        .array(
          dashboardInvoice.pick({ id: true, number: true, customerName: true }).extend({
            overpaidHalere: z.int().positive(),
          })
        )
        .min(1)
        .max(4),
    })
    .optional()
    .describe("Unsettled overpayments on original invoices, showing the four oldest first."),
  recent: z
    .array(dashboardInvoice)
    .max(5)
    .describe("Latest issued documents across all years, ordered by issue date descending."),
  inactiveCustomers: z.array(customer.extend({ lastIssueDate: z.iso.date() })).max(4),
});
export type Overview = z.output<typeof overview>;

export const dashboard = overview.extend({
  months: z
    .array(dashboardPeriod)
    .length(12)
    .describe(
      "Fixed current calendar year through today. Future months are zero. Use rows for the selected period."
    ),
  years: z
    .array(dashboardPeriod)
    .length(5)
    .describe("Fixed five calendar years through today. Use rows for the selected period."),
});
export type Dashboard = z.output<typeof dashboard>;

export function sumDashboardPeriods(rows: DashboardPeriod[]) {
  let invoiced = 0n,
    received = 0n,
    invoiceCount = 0,
    paymentCount = 0;
  for (const row of rows) {
    invoiced += BigInt(row.invoicedHalere);
    received += BigInt(row.receivedHalere);
    invoiceCount += row.invoiceCount;
    paymentCount += row.paymentCount;
  }
  return {
    invoicedHalere: String(invoiced),
    receivedHalere: String(received),
    invoiceCount,
    paymentCount,
  };
}
