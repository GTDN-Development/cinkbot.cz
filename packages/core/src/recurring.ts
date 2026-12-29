import { z } from "zod";
import { invoiceInput, invoiceListInput, invoiceRecord, invoiceWrite } from "./invoice.ts";
import { supplierSettings } from "./supplier.ts";
import { previousMonthEnd, type Interval } from "./recurring-calendar.ts";

export * from "./recurring-calendar.ts";

export function recurringInterval(
  nextDate: string,
  unit: Interval["unit"],
  every: number,
  monthEnd: boolean,
  saved?: { nextDate: string; interval: Interval } | null
): Interval {
  // An unrelated edit in February must not move a monthly schedule from the 31st to the 28th.
  const anchorDay =
    saved &&
    saved.nextDate === nextDate &&
    saved.interval.unit === unit &&
    saved.interval.monthEnd === monthEnd
      ? saved.interval.anchorDay
      : Number(nextDate.slice(-2));
  return { unit, every, monthEnd, anchorDay };
}

const date = z.iso.date().regex(/^[1-9]/);
const invoice = invoiceInput.shape;
const interval = z.strictObject({
  unit: z.enum(["days", "months"]),
  every: z.int().min(1).max(3650),
  monthEnd: z.boolean(),
  anchorDay: z.int().min(1).max(31),
});
export const recurringKey = z.strictObject({
  organizationId: invoice.organizationId,
  id: z.uuid(),
});
const editable = {
  ...recurringKey.shape,
  version: invoiceWrite.shape.version,
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\0\r\n]*$/),
  customerId: z.uuid(),
  nextDate: date.describe(
    "First or next issue day in Prague. See sendTime for the time of issuance."
  ),
  endDate: date.nullable().describe("Inclusive last day. Null keeps the schedule open."),
};
const sendTime = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  .nullable()
  .describe(
    "HH:mm in Europe/Prague to issue and email the PDF to the current customer address. Requires invoice:send. Null issues without email."
  );
const expectedRecipient = z
  .email()
  .max(254)
  .optional()
  .describe(
    "When scheduling email, reject a changed customer address at save or resume. Later occurrences use the current address."
  );
export const recurringTerms = z.strictObject({
  sendTime: sendTime.default(null),
  payer: z.boolean(),
  dueDays: supplierSettings.shape.dueDays,
  previousMonthTax: z.boolean(),
  paymentMethod: invoice.paymentMethod,
  bankAccountOverride: invoice.bankAccountOverride.removeDefault(),
  items: invoiceWrite.shape.invoice.shape.items.min(1),
  intro: invoice.intro,
  note: invoice.note,
  orderNumber: invoice.orderNumber,
});
export const recurringWrite = z
  .strictObject({
    ...editable,
    ...interval.omit({ anchorDay: true }).shape,
    ...recurringTerms.omit({ payer: true }).shape,
    sendTime: sendTime
      .optional()
      .describe(
        "Omit on creation for issue only. On edit, omit to keep the current time or set null to disable email."
      ),
    expectedRecipient,
  })
  .refine((value) => (value.unit === "months" ? value.every <= 120 : !value.monthEnd));
export type RecurringWrite = z.input<typeof recurringWrite>;

export const recurringRecord = z.strictObject({
  ...editable,
  ...recurringTerms.shape,
  customer: invoice.customer.unwrap(),
  customerArchived: z.boolean(),
  interval,
  startDate: date,
  lastDate: date.nullable(),
  status: z.enum(["active", "paused", "blocked", "ended"]),
  problem: z
    .string()
    .nullable()
    .describe(
      "For active schedules, a warning about the next run. Blocked schedules require a new save."
    ),
  totals: invoiceRecord.shape.totals,
});
export type RecurringInvoice = z.output<typeof recurringRecord>;
export const recurringChange = recurringKey.extend({
  version: invoiceRecord.shape.version,
  action: z.enum(["pause", "resume", "delete"]),
  expectedRecipient,
});
export const recurringSearch = z.strictObject({
  organizationId: invoiceListInput.shape.organizationId,
  search: invoiceListInput.shape.search,
  offset: invoiceListInput.shape.offset,
  limit: invoiceListInput.shape.limit,
});
const sum = z.strictObject({
  count: z.int().nonnegative(),
  netHalere: z.string().regex(/^\d+$/).describe("Amount excluding VAT in whole haléře."),
});
export const recurringList = z.strictObject({
  items: z.array(recurringRecord),
  total: z.int().nonnegative(),
  activeCount: z
    .int()
    .nonnegative()
    .describe("Active schedules without a known blocker, included in the forecast."),
  forecast: z.strictObject({
    months: z.array(sum.extend({ month: z.string() })).length(12),
    next30: sum,
    thisYear: sum,
    total: sum,
  }),
});
export type RecurringList = z.output<typeof recurringList>;

const month = new Intl.DateTimeFormat("cs-CZ", { month: "long", timeZone: "UTC" });
const czechDate = new Intl.DateTimeFormat("cs-CZ", {
  day: "numeric",
  month: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function expandRecurring(text: string, date: string) {
  return text.replace(/\{(mesic|rok|obdobi|minule_obdobi|datum)\}/g, (_, key: string) => {
    const day = new Date(key === "minule_obdobi" ? previousMonthEnd(date) : date);
    if (key === "datum") return czechDate.format(day);
    if (key === "mesic") return month.format(day);
    if (key === "rok") return String(day.getUTCFullYear());
    return month.format(day) + " " + day.getUTCFullYear();
  });
}
