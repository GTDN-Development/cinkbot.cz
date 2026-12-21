import { z } from "zod";

export const notificationKind = z.enum(["payment", "reminder", "delivery", "recurring"]);
export type NotificationKind = z.output<typeof notificationKind>;
export const notificationFilter = z.enum(["all", "payment", "reminder", "other"]);
export const notificationPageSize = 25;
export const notificationLabels = {
  payment: "Nespárované testovací platby",
  reminder: "Neuhrazené faktury po upomínce",
  delivery: "Potíže s doručením e-mailů",
  recurring: "Pozastavené vystavení pravidelné faktury",
} as const;

export const notificationItem = z.strictObject({
  id: z.string(),
  kind: notificationKind,
  target: z.uuid(),
  reference: z.string(),
  at: z.date(),
  amountHalere: z.int().positive().nullable(),
  detail: z.string().nullable(),
  openedAt: z.date().nullable(),
});
export type NotificationItem = z.output<typeof notificationItem>;
