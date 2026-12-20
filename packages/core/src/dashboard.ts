import { z } from "zod";

const count = z.int().nonnegative();
const amount = z
  .string()
  .regex(/^(0|[1-9]\d*)$/)
  .describe("Total in whole haléře as a decimal string.");
const balance = z.strictObject({ count, amountHalere: amount });
const customer = z.strictObject({ id: z.uuid(), name: z.string() });

export const dashboardPeriod = z.strictObject({
  period: z.string().regex(/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/),
  invoicedHalere: amount,
  receivedHalere: amount,
  invoiceCount: count,
  paymentCount: count,
});
export type DashboardPeriod = z.output<typeof dashboardPeriod>;

export const dashboardInvoice = z.strictObject({
  id: z.uuid(),
  number: z.string(),
  customerName: z.string(),
  issueDate: z.iso.date(),
  dueDate: z.iso.date(),
  grossHalere: z.int().nonnegative(),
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
  topCustomers: z.array(customer.extend({ count, amountHalere: amount })).max(5),
  due: z.array(dashboardInvoice).max(4),
  recent: z.array(dashboardInvoice).max(5),
  inactiveCustomers: z.array(customer.extend({ lastIssueDate: z.iso.date() })).max(4),
});
export type Dashboard = z.output<typeof dashboard>;
