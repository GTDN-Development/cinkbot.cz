import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { member, notificationPreferences, notificationReceipt } from "@cinkbot/db";
import { businessInput, defineOperation, OperationError, type Transaction } from "./operations.ts";
import { availableKinds, notificationFeed } from "./notification-feed.ts";
import {
  notificationFilter,
  notificationItem,
  notificationKind,
  notificationPageSize,
  type NotificationItem,
} from "./notifications.ts";
import { readBankTransaction } from "./bank-operations.ts";
import { bankEntry } from "./bank.ts";

async function membership(tx: Transaction, organizationId: string, userId: string) {
  const [viewer] = await tx
    .select({ memberId: member.id, organizationId: member.organizationId, role: member.role })
    .from(member)
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)));
  if (!viewer) throw new OperationError("access_denied");
  return viewer;
}

export const countNotifications = defineOperation({
  name: "count_notifications",
  description: "Unread notifications for the signed-in member of this profile.",
  permission: "business:read",
  kind: "read",
  input: businessInput,
  output: z.int().nonnegative(),
  async run({ tx, actor, business }) {
    const viewer = await membership(tx, business.id, actor.userId);
    const { rows } = await tx.execute<{ count: number }>(sql`
      ${notificationFeed(viewer)}
      select count(*)::integer as count from feed where opened_at is null
    `);
    return rows[0].count;
  },
});

export const listNotifications = defineOperation({
  name: "list_notifications",
  description: "List current notifications and the member's digest choices.",
  permission: "business:read",
  kind: "read",
  input: businessInput.extend({
    filter: notificationFilter.default("all"),
    offset: z.int().min(0).max(2147483647).default(0),
  }),
  output: z.strictObject({
    items: notificationItem.array(),
    more: z.boolean(),
    kinds: notificationKind.array(),
    digestKinds: notificationKind.array(),
  }),
  async run({ tx, actor, business }, input) {
    const viewer = await membership(tx, business.id, actor.userId);
    const filter =
      input.filter === "all"
        ? sql``
        : input.filter === "other"
          ? sql`where kind in ('delivery', 'recurring')`
          : sql`where kind = ${input.filter}`;
    type RawItem = Omit<NotificationItem, "at" | "openedAt" | "amountHalere"> & {
      at: string;
      openedAt: string | null;
      amountHalere: string | null;
    };
    const { rows } = await tx.execute<RawItem>(sql`
      ${notificationFeed(viewer)}
      select id, kind, target, reference, at, amount::text as "amountHalere", detail, opened_at as "openedAt"
      from feed ${filter} order by at desc, id desc
      limit ${notificationPageSize + 1} offset ${input.offset}
    `);
    const [settings] = await tx
      .select()
      .from(notificationPreferences)
      .where(eq(notificationPreferences.memberId, viewer.memberId));
    const kinds = availableKinds(viewer.role);
    return {
      items: rows.slice(0, notificationPageSize).map((row) => ({
        ...row,
        at: new Date(row.at),
        openedAt: row.openedAt === null ? null : new Date(row.openedAt),
        amountHalere: row.amountHalere === null ? null : Number(row.amountHalere),
      })),
      more: rows.length > notificationPageSize,
      kinds,
      digestKinds: kinds.filter((kind) => settings?.digestKinds.includes(kind)),
    };
  },
});

export const openNotification = defineOperation({
  name: "open_notification",
  description: "Mark this member’s alert as opened and resolve its current destination.",
  permission: "business:read",
  kind: "write",
  input: businessInput.extend({
    id: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[a-z0-9:-]+$/),
  }),
  output: z.strictObject({
    id: z.string(),
    kind: notificationKind,
    target: z.uuid(),
    payment: bankEntry.nullable(),
  }),
  async run(context, { organizationId, id }) {
    const { tx, actor } = context;
    const viewer = await membership(tx, organizationId, actor.userId);
    const {
      rows: [event],
    } = await tx.execute<Pick<NotificationItem, "kind" | "target">>(sql`
      ${notificationFeed(viewer)}
      select kind, target from feed where id = ${id}
    `);
    if (!event) throw new OperationError("not_found");
    const payment =
      event.kind === "payment"
        ? await readBankTransaction.run(context, { organizationId, id: event.target })
        : null;
    const openedAt = new Date();
    await tx
      .insert(notificationReceipt)
      .values({ memberId: viewer.memberId, eventId: id, openedAt })
      .onConflictDoUpdate({
        target: [notificationReceipt.memberId, notificationReceipt.eventId],
        set: { openedAt: sql`coalesce(${notificationReceipt.openedAt}, excluded.opened_at)` },
      });
    return { id, ...event, payment };
  },
});

export const setNotificationDigest = defineOperation({
  name: "set_notification_digest",
  description: "Opt into selected kinds of morning alerts for the current member only.",
  permission: "business:read",
  kind: "write",
  input: businessInput.extend({
    kinds: notificationKind.array().max(notificationKind.options.length),
  }),
  output: notificationKind.array(),
  async run({ tx, actor, business }, input) {
    const viewer = await membership(tx, business.id, actor.userId);
    const digestKinds = availableKinds(viewer.role).filter((kind) => input.kinds.includes(kind));
    if (digestKinds.length !== input.kinds.length) throw new OperationError("invalid_input");
    await tx
      .insert(notificationPreferences)
      .values({ memberId: viewer.memberId, digestKinds })
      .onConflictDoUpdate({ target: notificationPreferences.memberId, set: { digestKinds } });
    return digestKinds;
  },
});
