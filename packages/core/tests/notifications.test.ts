import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  bankTransaction,
  invoiceDelivery,
  member,
  notificationPreferences,
  notificationReceipt,
  recurringInvoice,
  user,
} from "@cinkbot/db";
import {
  countMemberNotifications,
  countNotifications,
  createCustomer,
  execute,
  issueInvoice,
  listMemberNotifications,
  listNotifications,
  openNotification,
  prepareInvoice,
  recordInvoicePayment,
  reviewBankTransaction,
  readBankOverview,
  scheduleNotificationDigests,
  deliverNotificationDigest,
  setNotificationDigest,
  updateSupplierSettings,
} from "../src/index.ts";
import { copyCustomer } from "../src/invoice.ts";
import * as feed from "../src/notification-feed.ts";
import { notificationPageSize } from "../src/notifications.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

beforeEach(() => {
  vi.stubEnv("CINKBOT_TEST_TRANSACTIONS", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

type Profile = Awaited<ReturnType<typeof fixture>>;

async function pending({ actor, organizationId }: Profile) {
  const [row] = await db
    .insert(bankTransaction)
    .values({
      organizationId,
      userId: actor.userId,
      externalId: randomUUID(),
      account: "123456/0100",
      source: "test",
      variableSymbol: "4321",
      reason: "unknown_symbol",
      paidOn: "2020-04-04",
      amountHalere: 123000,
    })
    .returning();
  return row;
}

it("opens only this member's alerts without resolving the payment and rechecks role and test mode", async () => {
  const profile = await fixture();
  const { actor, memberId, organizationId, other } = profile;
  const row = await pending(profile);
  const scope = { organizationId };
  const id = "payment:" + row.id;
  const view = () => execute(db, actor, listNotifications, scope);
  const count = () => execute(db, actor, countNotifications, scope);
  const open = () => execute(db, actor, openNotification, { ...scope, id });
  expect(await count()).toBe(1);
  expect((await view()).items).toMatchObject([{ id, openedAt: null, target: row.id }]);
  expect(await execute(db, actor, countNotifications, { organizationId: other })).toBe(0);
  await expect(
    execute(db, actor, openNotification, { organizationId: other, id })
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    execute(db, { ...actor, surface: "webmcp" }, listNotifications, scope)
  ).rejects.toMatchObject({ code: "access_denied" });
  const result = await open();
  expect(result.payment).toMatchObject({ id: row.id, status: "pending" });
  const openedAt = (await view()).items[0].openedAt;
  expect(openedAt).toBeInstanceOf(Date);
  await open();
  expect((await view()).items[0].openedAt).toEqual(openedAt);
  expect(await count()).toBe(0);
  expect(
    (await execute(db, actor, listNotifications, { ...scope, filter: "other" })).items
  ).toEqual([]);
  vi.stubEnv("CINKBOT_TEST_TRANSACTIONS", "0");
  expect((await view()).items).toEqual([]);
  await expect(open()).rejects.toMatchObject({ code: "not_found" });
  vi.stubEnv("CINKBOT_TEST_TRANSACTIONS", "1");
  await db.update(member).set({ role: "clerk" }).where(eq(member.id, memberId));
  expect((await view()).kinds).not.toContain("payment");
  expect((await view()).items).toEqual([]);
  await expect(open()).rejects.toMatchObject({ code: "not_found" });
  await expect(
    execute(db, actor, setNotificationDigest, { ...scope, version: 0, kinds: ["payment"] })
  ).rejects.toMatchObject({ code: "invalid_input" });
  await db.update(member).set({ role: "owner" }).where(eq(member.id, memberId));
  expect(await execute(db, actor, readBankOverview, scope)).toEqual({ pending: 1, balances: [] });
  const ignored = await execute(db, actor, reviewBankTransaction, {
    ...scope,
    id: row.id,
    action: "ignore",
  });
  expect((await view()).items).toEqual([]);
  expect(ignored).toMatchObject({ status: "ignored", paymentVersion: null, invoiceVersion: null });
  await execute(db, actor, reviewBankTransaction, {
    ...scope,
    id: row.id,
    action: "reopen",
    status: "ignored",
    paymentId: null,
    invoiceVersion: null,
    paymentVersion: null,
  });
  expect(await count()).toBe(1);
  const reopened = (await view()).items[0];
  expect(reopened).toMatchObject({ target: row.id, openedAt: null });
  expect(reopened.id).not.toBe(id);
  await expect(open()).rejects.toMatchObject({ code: "not_found" });
  expect(
    (await execute(db, actor, openNotification, { ...scope, id: reopened.id })).payment
  ).toMatchObject({ id: row.id, reviewVersion: 1 });
  expect(await count()).toBe(0);
});

async function addAccountant(organizationId: Profile["organizationId"]) {
  const colleague = await fixture();
  const memberId = randomUUID();
  await db.insert(member).values({
    id: memberId,
    organizationId,
    userId: colleague.actor.userId,
    role: "accountant",
    createdAt: new Date(),
  });
  return { ...colleague, organizationId, memberId };
}

function blockedSchedule(
  { actor, organizationId }: Profile,
  customerId: string
): typeof recurringInvoice.$inferInsert {
  return {
    organizationId,
    id: randomUUID(),
    version: 2,
    userId: actor.userId,
    customerId,
    name: "Kurz",
    status: "blocked",
    problem: "Chybí účet.",
    startDate: "2020-02-01",
    nextDate: "2020-02-01",
    unit: "months",
    every: 1,
    monthEnd: false,
    anchorDay: 1,
    terms: {},
    netHalere: 100,
  };
}

async function invoiceAlerts() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const scope = { organizationId };
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Test"),
    street: "U Lesa 8",
    city: "Písek",
    postalCode: "397 01",
    ico: "01234567",
  });
  const customer = await execute(db, actor, createCustomer, { ...scope, name: "Dílna" });
  const invoice = await execute(db, actor, issueInvoice, {
    ...scope,
    id: randomUUID(),
    requestId: randomUUID(),
    version: 0,
    invoice: {
      ...(await execute(db, actor, prepareInvoice, scope)),
      issueDate: "2020-01-01",
      dueDate: "2020-01-07",
      paymentMethod: "cash",
      customer: copyCustomer(organizationId, customer),
      items: [
        {
          id: randomUUID(),
          name: "Test",
          unit: "ks",
          quantity: "1",
          description: "",
          priceHalere: 20000,
          vatRate: 0,
          sourceId: null,
          sourceVersion: null,
        },
      ],
    },
  });
  const mail = {
    ...scope,
    requestHash: "x",
    invoiceId: invoice.id,
    version: 1,
    recipient: "buyer@example.test",
    replyTo: "owner@example.test",
    fromAddress: "team@example.test",
    subject: "Faktura",
    message: "Tajný text",
    userId: actor.userId,
    surface: "ui",
  };
  await db.insert(invoiceDelivery).values([
    { ...mail, requestId: randomUUID(), status: "failed", createdAt: new Date("2020-01-03") },
    {
      ...mail,
      requestId: randomUUID(),
      status: "bounced",
      createdAt: new Date("2020-01-04"),
      sentAt: new Date("2020-01-04"),
      bouncedAt: new Date("2020-01-05"),
    },
    {
      ...mail,
      requestId: randomUUID(),
      status: "sent",
      kind: "reminder",
      paymentVersion: 0,
      outstandingHalere: 20000,
      sentAt: new Date("2020-01-11"),
    },
  ]);
  const schedule = blockedSchedule(profile, customer.id);
  await db.insert(recurringInvoice).values(schedule);
  const pay = (paymentVersion: number) =>
    execute(db, actor, recordInvoicePayment, {
      ...scope,
      requestId: randomUUID(),
      id: invoice.id,
      version: invoice.version,
      paymentVersion,
      amountHalere: 10000,
      paidOn: "2020-02-10",
      method: "cash",
      note: "",
    });
  await pay(0);
  return { profile, scope, pay, mail, scheduleId: schedule.id };
}

it("uses the current balance, latest send attempt and blocked schedule for each member independently", async () => {
  const { profile, scope, pay, mail, scheduleId } = await invoiceAlerts();
  const { actor, organizationId } = profile;
  const colleague = await addAccountant(organizationId);
  const view = async (filter = "all") =>
    (await execute(db, actor, listNotifications, { ...scope, filter })).items;
  const count = () => execute(db, colleague.actor, countNotifications, scope);
  expect(await count()).toBe(3);
  const items = await view();
  expect(items.map((item) => item.kind)).toEqual(["recurring", "reminder", "delivery"]);
  expect(JSON.stringify(items)).not.toContain("Tajný text");
  expect(await view("reminder")).toMatchObject([{ amountHalere: 10000 }]);
  expect(await view("other")).toMatchObject([{ target: scheduleId }, { detail: "bounced" }]);
  await execute(db, colleague.actor, openNotification, { ...scope, id: items[0].id });
  expect(await count()).toBe(2);
  expect((await view())[0].openedAt).toBeNull();
  await pay(1);
  await db
    .insert(invoiceDelivery)
    .values({ ...mail, requestId: randomUUID(), status: "sent", sentAt: new Date() });
  await db
    .update(recurringInvoice)
    .set({ status: "paused", problem: null })
    .where(eq(recurringInvoice.id, scheduleId));
  expect(await view()).toEqual([]);
});

it("requires notification consent and omits the owner's bank notices and preferences from every integration", async () => {
  const { profile, scope, scheduleId } = await invoiceAlerts();
  const { actor, memberId, other } = profile;
  await pending(profile);
  await execute(db, actor, setNotificationDigest, {
    ...scope,
    version: 0,
    kinds: ["payment", "delivery"],
  });
  const old = await delegateGrant(profile, [
    "invoice:read",
    "dashboard:read",
    "invoice:emails:read",
  ]);
  const denied = { code: "access_denied" };
  await expect(execute(db, old, listMemberNotifications, scope)).rejects.toMatchObject(denied);
  await expect(execute(db, old, countMemberNotifications, scope)).rejects.toMatchObject(denied);
  const client = await delegateGrant(profile, ["notifications:read"]);
  await expect(
    execute(db, client, listMemberNotifications, { organizationId: other })
  ).rejects.toMatchObject(denied);
  await expect(
    execute(db, client, listMemberNotifications, { ...scope, filter: "payment" })
  ).rejects.toMatchObject({ code: "invalid_input" });
  const ui = await execute(db, actor, listNotifications, scope);
  expect(ui.items.map((row) => row.kind)).toEqual(["payment", "recurring", "reminder", "delivery"]);
  const items = ui.items
    .slice(1)
    .map((item) => ({ ...item, at: item.at.toISOString(), openedAt: null }));
  expect(items[0]).toMatchObject({ target: scheduleId, detail: "Chybí účet." });
  const clients = [
    client,
    { ...client, surface: "rest" },
    { ...actor, surface: "webmcp" },
  ] as const;
  for (const viewer of clients) {
    expect(await execute(db, viewer, listMemberNotifications, scope)).toEqual({
      items,
      more: false,
    });
    expect(await execute(db, viewer, countMemberNotifications, scope)).toEqual({ unread: 3 });
    await expect(execute(db, viewer, listNotifications, scope)).rejects.toMatchObject(denied);
    await expect(execute(db, viewer, countNotifications, scope)).rejects.toMatchObject(denied);
    await expect(
      execute(db, viewer, openNotification, { ...scope, id: items[0].id })
    ).rejects.toMatchObject(denied);
    await expect(
      execute(db, viewer, setNotificationDigest, { ...scope, version: 1, kinds: [] })
    ).rejects.toMatchObject(denied);
  }
  expect(await db.$count(notificationReceipt, eq(notificationReceipt.memberId, memberId))).toBe(0);
  expect(await execute(db, actor, countNotifications, scope)).toBe(4);
  await execute(db, actor, openNotification, { ...scope, id: items[0].id });
  const opened = await execute(db, client, listMemberNotifications, { ...scope, filter: "other" });
  expect(opened.items).toEqual([{ ...items[0], openedAt: expect.any(String) }, items[2]]);
  expect(
    await execute(db, client, listMemberNotifications, {
      ...scope,
      filter: "other",
      unreadOnly: true,
    })
  ).toEqual({ items: [items[2]], more: false });
  expect(
    await execute(db, client, listMemberNotifications, { ...scope, filter: "reminder" })
  ).toEqual({
    items: [items[1]],
    more: false,
  });
  expect(await execute(db, client, countMemberNotifications, scope)).toEqual({ unread: 2 });
});

it("paginates only visible alerts and keeps unread counts specific to the connected member", async () => {
  const profile = await fixture();
  const { organizationId, actor } = profile;
  const scope = { organizationId };
  const colleague = await addAccountant(organizationId);
  const customer = await execute(db, actor, createCustomer, { ...scope, name: "Dílna" });
  const schedules = Array.from({ length: notificationPageSize + 1 }, () =>
    blockedSchedule(profile, customer.id)
  );
  await db.insert(recurringInvoice).values(schedules);
  await pending(profile);
  const owner = await delegateGrant(profile, ["notifications:read"]);
  const second = await delegateGrant(colleague, ["notifications:read"]);
  const first = await execute(db, owner, listMemberNotifications, scope);
  expect(first.items).toHaveLength(notificationPageSize);
  expect(first.more).toBe(true);
  const last = await execute(db, owner, listMemberNotifications, {
    ...scope,
    offset: first.items.length,
  });
  expect(last.items).toHaveLength(1);
  expect(last.more).toBe(false);
  expect([...first.items, ...last.items].map(({ target }) => target).sort()).toEqual(
    schedules.map(({ id }) => id).sort()
  );
  await execute(db, actor, openNotification, { ...scope, id: first.items[0].id });
  const unread = await execute(db, owner, listMemberNotifications, { ...scope, unreadOnly: true });
  expect(unread).toEqual({ items: [...first.items.slice(1), ...last.items], more: false });
  expect(await execute(db, owner, countMemberNotifications, scope)).toEqual({
    unread: notificationPageSize,
  });
  expect(await execute(db, second, countMemberNotifications, scope)).toEqual({
    unread: schedules.length,
  });
  expect((await execute(db, second, listMemberNotifications, scope)).items[0].openedAt).toBeNull();
});

it("sends a single opted-in, unread morning digest for the verified member and drops receipts on revocation", async () => {
  const profile = await fixture();
  const { actor, organizationId, memberId } = profile;
  const row = await pending(profile);
  const run = (now = "2026-07-14T05:10:00Z") =>
    deliverNotificationDigest(db, send, { memberId, day: now.slice(0, 10) }, new Date(now));
  const send = vi.fn(async (_: { to: string; text: string }) => "sent" as const);
  await run();
  expect(send).not.toHaveBeenCalled();
  await execute(db, actor, setNotificationDigest, {
    organizationId,
    version: 0,
    kinds: ["payment"],
  });
  await run();
  expect(send).not.toHaveBeenCalled();
  await db.update(user).set({ emailVerified: true }).where(eq(user.id, actor.userId));
  await run("2026-07-14T04:50:00Z");
  expect(send).not.toHaveBeenCalled();
  await Promise.all([run(), run()]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toMatchObject({ to: actor.userId + "@example.test" });
  expect(send.mock.calls[0][0].text).toContain("/p/" + organizationId + "/upozorneni");
  expect(send.mock.calls[0][0].text).not.toContain(row.account);
  expect(await execute(db, actor, countNotifications, { organizationId })).toBe(1);
  await run("2026-07-15T05:00:00Z");
  expect(send).toHaveBeenCalledTimes(1);
  const another = await pending(profile);
  await execute(db, actor, openNotification, { organizationId, id: "payment:" + another.id });
  await run("2026-07-16T05:00:00Z");
  expect(send).toHaveBeenCalledTimes(1);
  await pending(profile);
  await db.update(member).set({ role: "clerk" }).where(eq(member.id, memberId));
  await run("2026-07-17T05:00:00Z");
  expect(send).toHaveBeenCalledTimes(1);
  await db.delete(member).where(eq(member.id, memberId));
  expect(
    await db.$count(notificationPreferences, eq(notificationPreferences.memberId, memberId))
  ).toBe(0);
  expect(await db.$count(notificationReceipt, eq(notificationReceipt.memberId, memberId))).toBe(0);
  await run("2026-12-19T06:00:00Z");
  expect(send).toHaveBeenCalledTimes(1);
});

it("rolls back a failed digest preparation and allows one same-day retry", async () => {
  const profile = await fixture();
  const { actor, memberId, organizationId } = profile;
  await db.update(user).set({ emailVerified: true }).where(eq(user.id, actor.userId));
  await pending(profile);
  await execute(db, actor, setNotificationDigest, {
    organizationId,
    version: 0,
    kinds: ["payment"],
  });
  const job = { memberId, day: "2026-07-14" };
  const now = new Date(job.day + "T05:10:00Z");
  const send = vi.fn(async () => "sent" as const);
  const run = () => deliverNotificationDigest(db, send, job, now);

  // Let the receipt insert succeed, then fail while rechecking the feed.
  const original = feed.notificationFeed;
  const read = vi
    .spyOn(feed, "notificationFeed")
    .mockImplementationOnce(original)
    .mockImplementationOnce(() => {
      throw new Error("Digest preparation interrupted");
    });
  try {
    await expect(run()).rejects.toThrow("Digest preparation interrupted");
  } finally {
    read.mockRestore();
  }
  expect(send).not.toHaveBeenCalled();
  expect(await db.$count(notificationReceipt, eq(notificationReceipt.memberId, memberId))).toBe(0);
  const [preferences] = await db
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.memberId, memberId));
  expect(preferences.lastDigestOn).toBeNull();
  await Promise.all([run(), run()]);
  expect(send).toHaveBeenCalledTimes(1);
});

it("retries only temporary digest failures and never resends an ambiguous handoff", async () => {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  await db.update(user).set({ emailVerified: true }).where(eq(user.id, actor.userId));
  await pending(profile);
  const preference = async (kinds: string[]) => {
    const { digestVersion } = await execute(db, actor, listNotifications, { organizationId });
    return execute(db, actor, setNotificationDigest, {
      organizationId,
      version: digestVersion,
      kinds,
    });
  };
  const send = vi
    .fn<Parameters<typeof deliverNotificationDigest>[1]>()
    .mockResolvedValueOnce("retry")
    .mockResolvedValueOnce("unknown")
    .mockResolvedValue("sent");
  const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
  const run = (day: number) => {
    const now = new Date(Date.UTC(2026, 11, day, 6, 0));
    return deliverNotificationDigest(
      db,
      send,
      { memberId: profile.memberId, day: now.toISOString().slice(0, 10) },
      now
    );
  };
  try {
    await preference(["delivery"]);
    await run(1);
    expect(send).not.toHaveBeenCalled();
    await preference(["payment"]);
    await run(2);
    await run(2);
    expect(send).toHaveBeenCalledTimes(1);
    await run(3);
    await run(4);
    expect(send).toHaveBeenCalledTimes(2);
    expect(warnings).toHaveBeenCalledWith("Notification digest delivery", "unknown");
    await pending(profile);
    await preference([]);
    await run(5);
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    warnings.mockRestore();
    await preference([]);
  }
});

it("queues one low-priority job per member in the Prague morning and skips stale or revoked jobs", async () => {
  const profile = await fixture();
  const { actor, memberId, organizationId } = profile;
  const day = "2026-07-14";
  const now = new Date(day + "T05:10:00Z");
  const jobs = async () =>
    (
      await db.execute(sql`
      select j.payload, j.priority, meta.task_identifier
      from graphile_worker._private_jobs j join graphile_worker.jobs meta using (id)
      where j.payload->>'memberId' = ${memberId}::text
    `)
    ).rows;
  await db.update(user).set({ emailVerified: true }).where(eq(user.id, actor.userId));
  await pending(profile);
  await scheduleNotificationDigests(db, now);
  expect(await jobs()).toEqual([]);
  await execute(db, actor, setNotificationDigest, {
    organizationId,
    version: 0,
    kinds: ["payment"],
  });
  await scheduleNotificationDigests(db, new Date(day + "T04:50:00Z"));
  expect(await jobs()).toEqual([]);
  await scheduleNotificationDigests(db, now);
  await scheduleNotificationDigests(db, now);
  const job = { memberId, day };
  expect(await jobs()).toEqual([
    { payload: job, priority: 10, task_identifier: "deliver_notification_digest" },
  ]);
  const send = vi.fn(async () => "sent" as const);
  await deliverNotificationDigest(db, send, job, new Date("2026-07-15T05:10:00Z"));
  expect(send).not.toHaveBeenCalled();
  await db.delete(member).where(eq(member.id, memberId));
  await deliverNotificationDigest(db, send, job, now);
  expect(send).not.toHaveBeenCalled();
});
