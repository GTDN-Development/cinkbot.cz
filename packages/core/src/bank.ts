import { z } from "zod";
import { paymentFields } from "./invoice-payment.ts";
import { supplierSettings } from "./supplier.ts";

// Only providers with verified delivery qualify for the real inbox.
// Text-only preview adapters are deliberately registered separately.
export const mailBanks = [{ code: "3030", source: "airbank", name: "Air Bank" }] as const;
export function bankForAccount(account: string) {
  return mailBanks.find((bank) => account.endsWith("/" + bank.code));
}
export function bankForSource(source: string | null) {
  return mailBanks.find((bank) => bank.source === source);
}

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
  "possible_duplicate",
  "manual",
  "own_transfer",
  "reopened",
]);
export const bankStatus = z.enum(["pending", "matched", "ignored", "reversed"]);
export const bankEntry = transferFields.extend({
  source: z.enum(["test", ...mailBanks.map((bank) => bank.source)] as const),
  id: z.uuid(),
  invoiceId: z.uuid().nullable(),
  invoiceNumber: z.string().nullable(),
  paymentId: z.uuid().nullable(),
  invoiceVersion: z.int().positive().nullable(),
  paymentVersion: z.int().nonnegative().nullable(),
  reversalBlocked: z.boolean(),
  reviewVersion: z.int().nonnegative(),
  status: bankStatus,
  reason: discrepancy.nullable(),
  expectedHalere: z.int().positive().nullable(),
});
export const bankSuggestion = z.strictObject({
  id: z.uuid(),
  number: z.string(),
  customerName: z.string(),
  issueDate: z.iso.date(),
  variableSymbol: z.string().nullable(),
  bankAccount: z.string(),
  paymentMethod: z.enum(["bank", "cash"]),
  version: z.int().positive(),
  paymentVersion: z.int().nonnegative(),
  outstandingHalere: z.int().positive(),
  hint: z.enum(["symbol", "history", "amount"]),
});
export type BankCandidate = Omit<z.output<typeof bankSuggestion>, "hint">;
export type BankEntry = z.output<typeof bankEntry>;
export const bankPageSize = 25;
