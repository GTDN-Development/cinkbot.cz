import { z } from "zod";
import { invoiceRecord } from "./invoice.ts";

// Mail headers accept one value only. Check control characters before trimming.
const header = z
  .string()
  .regex(/^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]*$/)
  .trim();
const mailbox = header.max(254).pipe(z.email());

export const invoiceEmailInput = z.strictObject({
  recipient: mailbox,
  subject: header.min(1).max(200),
  message: z
    .string()
    .min(1)
    .max(10000)
    .regex(/^[^\0]*$/)
    .regex(/\S/),
  replyTo: mailbox.describe("Use the Reply-To address returned by the preparation step."),
});

// An incomplete configuration is visible in the composer before the first send.
const mailForm = z.strictObject({
  recipient: z.string(),
  subject: z.string(),
  message: z.string(),
  replyTo: z.string(),
  fromAddress: z.string(),
  version: invoiceRecord.shape.version,
});
export const invoiceEmailForm = mailForm.extend({
  creditVersion: z.int().positive().optional(),
});
export type InvoiceEmailForm = z.output<typeof invoiceEmailForm>;

const status = z.enum(["queued", "sending", "sent", "failed", "unknown", "cancelled", "bounced"]);
export const invoiceReminderForm = mailForm.extend({
  paymentVersion: z.int().nonnegative(),
  outstandingHalere: z.int().positive(),
  lastReminderId: z.uuid().nullable(),
  lastReminderAt: z.iso.datetime().nullable(),
  lastReminderStatus: status.nullable(),
  reminderCount: z.int().nonnegative(),
});
export type InvoiceReminderForm = z.output<typeof invoiceReminderForm>;

export const invoiceDelivery = invoiceEmailInput.extend({
  id: z.uuid(),
  invoiceId: z.uuid(),
  version: invoiceRecord.shape.version,
  fromAddress: z.email().max(254),
  kind: z.enum(["invoice", "reminder"]),
  creditVersion: invoiceEmailForm.shape.creditVersion.describe(
    "Credit history approved with this invoice email, if any."
  ),
  paymentVersion: z.int().nonnegative().nullable(),
  outstandingHalere: z.int().positive().nullable(),
  status,
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  sentAt: z.iso.datetime().nullable(),
  bouncedAt: z.iso.datetime().optional(),
  actor: z.string(),
  retryOf: z.uuid().nullable(),
});
export type InvoiceDelivery = z.output<typeof invoiceDelivery>;

const crowns = new Intl.NumberFormat("cs-CZ");
const day = new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague" });

export function formatEmailAmount(halere: number) {
  // Format the two parts separately to retain every haléř for large totals.
  const digits = String(halere).padStart(3, "0");
  const fraction = digits.slice(-2);
  return (
    crowns.format(Number(digits.slice(0, -2))) +
    (fraction === "00" ? "" : "," + fraction) +
    "\u00a0Kč"
  );
}

type TemplateData = {
  number: string;
  dueDate: string;
  amountHalere: number;
  supplierName: string;
  bankAccount?: string;
  variableSymbol?: string | null;
};

// Use the same substitution and fallbacks in settings and the send dialog.
// The caller supplies the original total for an invoice or the open balance for a reminder.
export function renderEmailTemplate(
  kind: "invoice" | "reminder",
  subject: string,
  body: string,
  data: TemplateData
) {
  const values: Record<string, string> = {
    "{číslo}": data.number,
    "{částka}": formatEmailAmount(data.amountHalere),
    "{splatnost}": day.format(new Date(data.dueDate)),
  };
  const expand = (value: string) =>
    value.replace(/\{(?:číslo|částka|splatnost)\}/g, (token) => values[token]);
  const reminder = kind === "reminder";
  const defaultSubject = reminder
    ? "Připomenutí úhrady faktury č. " + data.number
    : "Faktura " + data.number + " – " + data.supplierName;
  const payment = data.bankAccount
    ? "Prosíme o úhradu na účet " +
      data.bankAccount +
      (data.variableSymbol ? " s variabilním symbolem " + data.variableSymbol : "") +
      "."
    : "Prosíme, ozvěte se nám a domluvíme se na úhradě.";
  const defaultBody = reminder
    ? [
        "Dobrý den,",
        expand("u faktury č. {číslo} se splatností {splatnost} zbývá uhradit {částka}. ") + payment,
        "Pokud jste už platbu odeslali, považujte prosím tuto zprávu za bezpředmětnou.",
        "Děkujeme a přejeme hezký den.\n" + data.supplierName,
      ].join("\n\n")
    : expand(
        "Dobrý den,\n\nv příloze posílám fakturu {číslo} na {částka} se splatností {splatnost}.\n\nS pozdravem\n"
      ) + data.supplierName;
  return {
    subject: subject.trim() ? expand(subject.trim()) : defaultSubject,
    message: body.trim() ? expand(body) : defaultBody,
  };
}
