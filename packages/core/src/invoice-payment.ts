import { z } from "zod";

export const invoiceSettlement = z.strictObject({
  paymentVersion: z
    .int()
    .nonnegative()
    .describe("Changes after each payment, refund, reversal or credit note."),
  creditedHalere: z.int().positive().optional().describe("Gross amount offset by credit notes."),
  paidHalere: z.int().nonnegative(),
  outstandingHalere: z.int().nonnegative(),
  overpaidHalere: z.int().nonnegative(),
  status: z.enum(["unpaid", "partial", "paid", "overpaid", "credited"]),
});
export type InvoiceSettlement = z.output<typeof invoiceSettlement>;

export const paymentFields = z.strictObject({
  amountHalere: z
    .int()
    .positive()
    .describe(
      "Positive amount in whole haléře, up to the outstanding balance or overpayment (100 = 1 CZK)."
    ),
  refund: z
    .boolean()
    .optional()
    .describe("Set true only for money already returned to the customer."),
  paidOn: z.iso
    .date()
    .regex(/^[1-9]/)
    .describe("Date received or refunded, no later than today in Prague."),
  method: z.enum(["bank", "cash"]),
  note: z
    .string()
    .trim()
    .max(500)
    .regex(/^[^\0]*$/)
    .describe("Internal note, never included on the invoice."),
});

export type PaymentFields = z.output<typeof paymentFields>;

export const invoicePayment = paymentFields.extend({
  id: z.uuid(),
  invoiceId: z.uuid(),
  version: z.int().positive(),
  createdAt: z.iso.datetime(),
  actor: z.string(),
  autoMatched: z.literal(true).optional(),
  reversedAt: z.iso.datetime().nullable(),
  reversedBy: z.string().nullable(),
});
export type InvoicePayment = z.output<typeof invoicePayment>;
