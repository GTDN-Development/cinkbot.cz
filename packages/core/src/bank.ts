import { z } from "zod";
import { paymentFields } from "./invoice-payment.ts";
import { supplierSettings } from "./supplier.ts";

export const transferFields = z.strictObject({
  externalId: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\0\r\n]+$/),
  account: supplierSettings.shape.bankAccount.min(1),
  variableSymbol: z
    .string()
    .trim()
    .regex(/^\d{0,10}$/),
  amountHalere: paymentFields.shape.amountHalere,
  paidOn: paymentFields.shape.paidOn,
});
export const discrepancy = z.enum([
  "missing_symbol",
  "unknown_symbol",
  "ambiguous",
  "account",
  "cash",
  "settled",
  "date",
  "partial",
  "overpayment",
]);
export const bankStatus = z.enum(["pending", "matched", "ignored", "reversed"]);
export const bankEntry = transferFields.extend({
  id: z.uuid(),
  invoiceId: z.uuid().nullable(),
  invoiceNumber: z.string().nullable(),
  paymentId: z.uuid().nullable(),
  status: bankStatus,
  reason: discrepancy.nullable(),
  expectedHalere: z.int().positive().nullable(),
});
export type BankEntry = z.output<typeof bankEntry>;
export const bankPageSize = 25;
