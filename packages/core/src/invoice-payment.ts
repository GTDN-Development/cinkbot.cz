import { z } from "zod";

export const invoiceSettlement = z.strictObject({
  paymentVersion: z.int().nonnegative().describe("Changes after each payment or reversal."),
  paidHalere: z.int().nonnegative(),
  outstandingHalere: z.int().nonnegative(),
  overpaidHalere: z.int().nonnegative(),
  status: z.enum(["unpaid", "partial", "paid", "overpaid"]),
});
export type InvoiceSettlement = z.output<typeof invoiceSettlement>;

export const paymentFields = z.strictObject({
  amountHalere: z
    .int()
    .positive()
    .describe("Received amount in whole haléře, up to the outstanding balance (100 = 1 CZK)."),
  paidOn: z.iso
    .date()
    .regex(/^[1-9]/)
    .describe("Date received, no later than today in Prague."),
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
  reversedAt: z.iso.datetime().nullable(),
  reversedBy: z.string().nullable(),
});
export type InvoicePayment = z.output<typeof invoicePayment>;
