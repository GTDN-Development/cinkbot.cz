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
export const invoiceEmailForm = z.strictObject({
  recipient: z.string(),
  subject: z.string(),
  message: z.string(),
  replyTo: z.string(),
  fromAddress: z.string(),
  version: invoiceRecord.shape.version,
});
export type InvoiceEmailForm = z.output<typeof invoiceEmailForm>;

const status = z.enum(["queued", "sending", "sent", "failed", "unknown", "cancelled", "bounced"]);
export const invoiceReminderForm = invoiceEmailForm.extend({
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
