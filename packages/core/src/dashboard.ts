import { z } from "zod";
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
  invoiced: ranking.describe("Issued documents including credit notes, by net billed amount."),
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

export const dashboard = z.strictObject({
  today: z.iso.date(),
  draftCount: count,
  outstanding: balance.describe("Unpaid balances across all years, excluding overpayments."),
  overdue: balance.extend({ oldestDueDate: z.iso.date().nullable() }),
  months: z
    .array(dashboardPeriod)
    .length(12)
    .describe("Calendar months of the current year, ascending."),
  years: z
    .array(dashboardPeriod)
    .length(5)
    .describe("Calendar years up to the current year, ascending."),
  customerCount: count.describe(
    "Distinct customers invoiced this calendar year, including archived customers."
  ),
  topCustomers: ranking,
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
  recent: z.array(dashboardInvoice).max(5),
  inactiveCustomers: z.array(customer.extend({ lastIssueDate: z.iso.date() })).max(4),
});
export type Dashboard = z.output<typeof dashboard>;

export const overview = dashboard.omit({ months: true, years: true }).extend({
  period: reportPeriod,
  rows: z.array(
    dashboardPeriod.extend({ period: z.union([dashboardPeriod.shape.period, z.iso.date()]) })
  ),
  refundCount: count.describe("Unreversed refunds included in the payment counts."),
  customerCount: count.describe("Distinct customers invoiced in the selected period."),
});
export type Overview = z.output<typeof overview>;
