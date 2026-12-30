import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  invoiceChange,
  invoiceDelivery,
  member,
  operationEvent,
  recurringInvoice,
} from "@cinkbot/db";
import {
  createCatalogItem,
  setCatalogItemArchived,
  createCustomer,
  setCustomerArchived,
  updateCustomer,
} from "../src/directory-operations.ts";
import {
  correctInvoice,
  issueInvoice,
  listInvoices,
  readInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { execute } from "../src/operations.ts";
import {
  previewRecurringInvoice,
  saveRecurringInvoice,
  changeRecurringInvoice,
  readRecurringInvoice,
  readRecurringPage,
  listRecurringInvoices,
  runRecurringInvoices,
} from "../src/recurring-operations.ts";
import { type RecurringWrite } from "../src/recurring.ts";
import { previewVatChange, updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Already January 31 in Prague.
  vi.setSystemTime(new Date("2032-01-30T23:10:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

async function example() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const supplier = await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Školení"),
    ico: "01234567",
    street: "U Lesa 8",
    city: "Písek",
    postalCode: "397 01",
    dic: "CZ01234567",
    vatStatus: "payer",
    bankAccount: "1234570/0100",
  });
  const buyer = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Pekárna",
    email: "billing@example.test",
  });
  const key = { organizationId, id: randomUUID() };
  const input: RecurringWrite = {
    ...key,
    version: 0,
    name: "Údržba",
    customerId: buyer.id,
    nextDate: "2032-01-31",
    endDate: "2032-03-31",
    every: 1,
    unit: "months",
    monthEnd: false,
    previousMonthTax: true,
    dueDays: 7,
    items: [
      {
        id: randomUUID(),
        sourceId: null,
        sourceVersion: null,
        name: "Servis – {obdobi}",
        quantity: "2",
        unit: "hod",
        description: "Dne {datum}",
        priceHalere: 40000,
        vatRate: 21,
      },
    ],
    paymentMethod: "bank",
    bankAccountOverride: null,
    intro: "Služby za {obdobi}",
    note: "Za {minule_obdobi}",
    orderNumber: "Z01",
  };
  return { ...profile, input, key, buyer, supplier };
}

async function mailingExample() {
  const profile = await example();
  const { actor, supplier, input, buyer, organizationId } = profile;
  const settings = await execute(db, actor, updateSupplierSettings, {
    ...supplier,
    email: "reply@example.test",
    emailSubject: "Doklad {číslo}",
  });
  const schedule = { ...input, sendTime: "00:30", expectedRecipient: buyer.email };
  const deliveries = () =>
    db.select().from(invoiceDelivery).where(eq(invoiceDelivery.organizationId, organizationId));
  const issued = () => execute(db, actor, listInvoices, { organizationId });
  return { ...profile, settings, schedule, deliveries, issued };
}

it("queues the current customer's PDF once at the Prague minute across concurrent scheduler ticks", async () => {
  const { actor, schedule, key, buyer, deliveries, issued } = await mailingExample();
  expect(await execute(db, actor, previewRecurringInvoice, schedule)).toMatchObject({
    sendTime: "00:30",
    issuesOnSave: false,
  });
  const saved = await execute(db, actor, saveRecurringInvoice, schedule);
  expect(saved).toMatchObject({ sendTime: "00:30", lastDate: null });
  const { archived: _, ...contact } = buyer;
  await execute(db, actor, updateCustomer, { ...contact, email: "current@example.test" });
  vi.setSystemTime(new Date("2032-01-30T23:29:59Z"));
  await runRecurringInvoices(db);
  expect((await issued()).total).toBe(0);
  expect(await deliveries()).toHaveLength(0);
  vi.setSystemTime(new Date("2032-01-30T23:30:00Z"));
  await Promise.all([runRecurringInvoices(db), runRecurringInvoices(db)]);
  await runRecurringInvoices(db);
  const { items } = await issued();
  expect(items).toMatchObject([{ number: "2032-001", issueDate: "2032-01-31" }]);
  expect(await deliveries()).toMatchObject([
    {
      invoiceId: items[0].id,
      version: 1,
      status: "queued",
      recipient: "current@example.test",
      replyTo: "reply@example.test",
      subject: "Doklad 2032-001",
      surface: "scheduler",
    },
  ]);
  expect(await execute(db, actor, readRecurringInvoice, key)).toMatchObject({
    lastDate: "2032-01-31",
    nextDate: "2032-02-29",
    sendTime: "00:30",
  });
});

it("requires send permission even on indirect edits and resume, and checks the address before sending", async () => {
  const profile = await mailingExample();
  const { actor, schedule, input, key, deliveries } = profile;
  const limited = await delegateGrant(profile, [
    "invoice:recurring:write",
    "invoice:read",
    "invoice:write",
    "directory:read",
  ]);
  const sender = await delegateGrant(profile, ["invoice:recurring:write", "invoice:send"]);
  const denied = { code: "access_denied" };
  await expect(execute(db, limited, saveRecurringInvoice, schedule)).rejects.toMatchObject(denied);
  await expect(execute(db, limited, previewRecurringInvoice, schedule)).rejects.toMatchObject(
    denied
  );
  const stale = { expectedRecipient: "outdated@example.test" };
  await expect(
    execute(db, actor, saveRecurringInvoice, { ...schedule, ...stale })
  ).rejects.toMatchObject({
    code: "conflict",
    issues: [{ field: "expectedRecipient", code: "changed" }],
  });
  const saved = await execute(db, sender, saveRecurringInvoice, schedule);
  await expect(
    execute(db, limited, saveRecurringInvoice, { ...input, version: saved.version })
  ).rejects.toMatchObject(denied);
  const paused = await execute(db, limited, changeRecurringInvoice, {
    ...key,
    version: saved.version,
    action: "pause",
  });
  vi.setSystemTime(new Date("2032-01-30T23:32:00Z"));
  await runRecurringInvoices(db);
  const resume = { ...key, version: paused.version, action: "resume" };
  await expect(execute(db, limited, changeRecurringInvoice, resume)).rejects.toMatchObject(denied);
  await expect(
    execute(db, actor, changeRecurringInvoice, { ...resume, ...stale })
  ).rejects.toMatchObject({ code: "conflict" });
  expect(await deliveries()).toHaveLength(0);
  await execute(db, sender, changeRecurringInvoice, resume);
  expect(await deliveries()).toHaveLength(1);
});

it("keeps a directory-only client from redirecting active invoice deliveries", async () => {
  const profile = await mailingExample();
  const { actor, schedule, buyer } = profile;
  const directory = await delegateGrant(profile, ["directory:write"]);
  const { archived: _, ...original } = buyer;
  await execute(db, actor, saveRecurringInvoice, schedule);
  const changes = { ...original, email: "updated@example.test" };
  await expect(execute(db, directory, updateCustomer, changes)).rejects.toMatchObject({
    code: "access_denied",
  });
  const updated = await execute(db, directory, updateCustomer, {
    ...original,
    name: "Pekárna s.r.o.",
  });
  expect(updated.email).toBe(buyer.email);
  const sender = await delegateGrant(profile, ["directory:write", "invoice:send"]);
  expect(
    await execute(db, sender, updateCustomer, { ...changes, version: updated.version })
  ).toMatchObject({
    email: changes.email,
  });
});

it("leaves a schedule paused when a reply address is missing on resume", async () => {
  const { actor, schedule, key, settings, deliveries } = await mailingExample();
  const saved = await execute(db, actor, saveRecurringInvoice, schedule);
  const paused = await execute(db, actor, changeRecurringInvoice, {
    ...key,
    version: saved.version,
    action: "pause",
  });
  await execute(db, actor, updateSupplierSettings, { ...settings, email: "" });
  await expect(
    execute(db, actor, changeRecurringInvoice, {
      ...key,
      version: paused.version,
      action: "resume",
    })
  ).rejects.toMatchObject({
    code: "invalid_input",
    issues: [{ field: "sendTime", code: "missing_reply_to" }],
  });
  expect(await execute(db, actor, readRecurringInvoice, key)).toMatchObject({
    status: "paused",
    version: paused.version,
  });
  expect(await deliveries()).toHaveLength(0);
});

it("warns before the due date and blocks issuance if a scheduled recipient is removed", async () => {
  const { actor, key, schedule, buyer, deliveries, issued, organizationId } =
    await mailingExample();
  await execute(db, actor, saveRecurringInvoice, schedule);
  const { archived: _, ...contact } = buyer;
  await execute(db, actor, updateCustomer, { ...contact, email: "" });
  expect(await execute(db, actor, listRecurringInvoices, { organizationId })).toMatchObject({
    activeCount: 0,
    items: [{ status: "active", problem: expect.stringContaining("e-mail odběratele") }],
  });
  vi.setSystemTime(new Date("2032-01-30T23:30:00Z"));
  await runRecurringInvoices(db);
  const blocked = await execute(db, actor, readRecurringInvoice, key);
  expect(blocked).toMatchObject({
    status: "blocked",
    lastDate: null,
    problem: expect.stringContaining("e-mail odběratele"),
  });
  expect((await issued()).total).toBe(0);
  await expect(
    execute(db, actor, saveRecurringInvoice, {
      ...schedule,
      expectedRecipient: undefined,
      version: blocked.version,
    })
  ).rejects.toMatchObject({
    code: "invalid_input",
    issues: [{ field: "customerId", code: "missing_email" }],
  });
  await execute(db, actor, saveRecurringInvoice, {
    ...schedule,
    sendTime: null,
    version: blocked.version,
  });
  expect((await issued()).items).toMatchObject([{ number: "2032-001" }]);
  expect(await deliveries()).toHaveLength(0);
});

it("rolls back the invoice and number when the generated mail cannot be queued and allows repair", async () => {
  const { actor, schedule, settings, deliveries, issued } = await mailingExample();
  const bad = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    emailSubject: "{částka}".repeat(25),
  });
  const due = {
    ...schedule,
    sendTime: "00:10",
    endDate: schedule.nextDate,
    items: [{ ...schedule.items[0], priceHalere: 1234567 }],
  };
  expect(await execute(db, actor, previewRecurringInvoice, due)).toMatchObject({
    issuesOnSave: true,
  });
  const blocked = await execute(db, actor, saveRecurringInvoice, due);
  expect(blocked).toMatchObject({
    status: "blocked",
    lastDate: null,
    problem: expect.stringContaining("šablonu"),
  });
  expect((await issued()).total).toBe(0);
  expect(await deliveries()).toHaveLength(0);
  await execute(db, actor, updateSupplierSettings, { ...bad, emailSubject: "Doklad {číslo}" });
  const repaired = await execute(db, actor, saveRecurringInvoice, {
    ...due,
    version: blocked.version,
  });
  expect(repaired.status).toBe("ended");
  expect((await issued()).items).toMatchObject([{ number: "2032-001" }]);
  expect(await deliveries()).toMatchObject([{ subject: "Doklad 2032-001" }]);
});

it("previews the next expanded invoice without saving, issuing or consuming its number", async () => {
  const profile = await example();
  const { actor, input, key, organizationId } = profile;
  const scopes = ["invoice:recurring:write", "invoice:read", "invoice:write", "directory:read"];
  for (const omitted of scopes) {
    const limited = await delegateGrant(
      profile,
      scopes.filter((scope) => scope !== omitted)
    );
    await expect(execute(db, limited, previewRecurringInvoice, input)).rejects.toMatchObject({
      code: "access_denied",
    });
  }
  const agent = await delegateGrant(profile, scopes);
  const preview = (values: RecurringWrite) => execute(db, agent, previewRecurringInvoice, values);
  const result = await preview(input);
  expect(result).toMatchObject({
    blockers: [],
    nextDate: input.nextDate,
    issuesOnSave: true,
    invoice: {
      issueDate: input.nextDate,
      dueDate: "2032-02-07",
      taxDate: "2031-12-31",
      intro: "Služby za leden 2032",
      note: "Za prosinec 2031",
      items: [{ name: "Servis – leden 2032", description: "Dne 31. 1. 2032" }],
    },
    totals: { netHalere: 80000, vatHalere: 16800, grossHalere: 96800 },
  });
  expect(result).not.toHaveProperty("number");
  expect(await preview(input)).toEqual(result);
  expect((await execute(db, actor, listRecurringInvoices, { organizationId })).total).toBe(0);
  expect((await execute(db, actor, listInvoices, { organizationId })).total).toBe(0);
  await execute(db, actor, saveRecurringInvoice, input);
  const [issued] = (await execute(db, actor, listInvoices, { organizationId })).items;
  expect(issued).toMatchObject({ number: "2032-001", totals: result.totals });
  expect(
    (await execute(db, actor, readInvoice, { organizationId, id: issued.id })).invoice
  ).toMatchObject(result.invoice);
  await expect(preview(input)).rejects.toMatchObject({ code: "conflict" });
  await expect(preview({ ...input, version: 1 })).rejects.toMatchObject({ code: "conflict" });
  const saved = await execute(db, actor, readRecurringInvoice, key);
  expect(
    await preview({ ...input, version: saved.version, nextDate: saved.nextDate })
  ).toMatchObject({
    nextDate: "2032-02-29",
    issuesOnSave: false,
    invoice: { intro: "Služby za únor 2032" },
  });
  expect(await execute(db, actor, readRecurringInvoice, key)).toEqual(saved);
});

it("issues immediately in Prague, serializes concurrent workers, and keeps the original monthly day after February edits", async () => {
  const { actor, input, key, buyer, organizationId } = await example();
  const first = await execute(db, actor, saveRecurringInvoice, input);
  expect(first).toMatchObject({
    nextDate: "2032-02-29",
    lastDate: "2032-01-31",
    interval: { anchorDay: 31 },
    status: "active",
  });
  await expect(execute(db, actor, saveRecurringInvoice, input)).rejects.toMatchObject({
    code: "conflict",
  });
  const history = () => execute(db, actor, listInvoices, { organizationId, recurringId: key.id });
  const [january] = (await history()).items;
  expect(january).toMatchObject({
    number: "2032-001",
    issueDate: "2032-01-31",
    dueDate: "2032-02-07",
    taxDate: "2031-12-31",
    note: "Za prosinec 2031",
    intro: "Služby za leden 2032",
    items: [{ name: "Servis – leden 2032", description: "Dne 31. 1. 2032" }],
    totals: { netHalere: 80000, vatHalere: 16800, grossHalere: 96800 },
    customer: { fields: { name: "Pekárna" } },
  });
  const invoiceKey = { organizationId, id: january.id };
  expect(await execute(db, actor, readInvoice, invoiceKey)).toMatchObject({
    recurring: { id: key.id, date: "2032-01-31", deleted: false },
    events: [{ actor: "Automaticky podle šablony" }],
  });
  await expect(
    execute(db, actor, saveRecurringInvoice, { ...input, version: first.version })
  ).rejects.toMatchObject({ code: "invalid_input" });
  const edited = await execute(db, actor, saveRecurringInvoice, {
    ...input,
    version: first.version,
    nextDate: first.nextDate,
    note: "Nová poznámka",
  });
  expect(edited.interval.anchorDay).toBe(31);
  const { archived: _, ...contact } = buyer;
  await execute(db, actor, updateCustomer, { ...contact, name: "Nová pekárna" });
  await Promise.all([
    runRecurringInvoices(db, "2032-02-29"),
    runRecurringInvoices(db, "2032-02-29"),
  ]);
  expect((await history()).items).toMatchObject([
    {
      issueDate: "2032-02-29",
      number: "2032-002",
      note: "Nová poznámka",
      customer: { fields: { name: "Nová pekárna" } },
    },
    { id: january.id, customer: { fields: { name: "Pekárna" } } },
  ]);
  await runRecurringInvoices(db, "2032-04-04");
  await runRecurringInvoices(db, "2032-04-05");
  const ended = await execute(db, actor, readRecurringInvoice, key);
  expect(ended).toMatchObject({ status: "ended", lastDate: "2032-03-31" });
  expect((await history()).total).toBe(3);
  const events = await db
    .select()
    .from(operationEvent)
    .where(eq(operationEvent.organizationId, organizationId));
  expect(events.filter((event) => event.surface === "scheduler")).toHaveLength(3);
  expect(
    await db
      .select()
      .from(invoiceDelivery)
      .where(eq(invoiceDelivery.organizationId, organizationId))
  ).toHaveLength(0);

  const {
    supplier,
    customer,
    issueDate,
    dueDate,
    taxDate,
    paymentMethod,
    items,
    bankAccountOverride,
    orderNumber,
  } = january;
  await execute(db, actor, correctInvoice, {
    ...invoiceKey,
    version: 1,
    requestId: randomUUID(),
    invoice: {
      organizationId,
      supplier,
      customer,
      issueDate,
      dueDate,
      taxDate,
      paymentMethod,
      items,
      bankAccountOverride,
      orderNumber,
      note: "Oprava",
    },
  });
  await execute(db, actor, changeRecurringInvoice, {
    ...key,
    version: ended.version,
    action: "delete",
  });
  await expect(execute(db, actor, readRecurringInvoice, key)).rejects.toMatchObject({
    code: "not_found",
  });
  expect((await history()).items.map((row) => row.number)).toEqual([
    "2032-003",
    "2032-002",
    "2032-001",
  ]);
  expect((await execute(db, actor, readInvoice, invoiceKey)).recurring?.deleted).toBe(true);
});

it("shares one series across concurrent workers and retries of a manual draft issue", async () => {
  const { actor, input, key, organizationId } = await example();
  const future = { ...input, nextDate: "2032-02-01" };
  const { invoice } = await execute(db, actor, previewRecurringInvoice, future);
  const template = await execute(db, actor, saveRecurringInvoice, future);
  const { id, version } = await execute(db, actor, saveInvoiceDraft, {
    organizationId,
    id: randomUUID(),
    version: 0,
    requestId: randomUUID(),
    invoice,
  });
  const request = { organizationId, id, version, requestId: randomUUID(), invoice };
  const [issued, retry] = await Promise.all([
    execute(db, actor, issueInvoice, request),
    execute(db, actor, issueInvoice, request),
    runRecurringInvoices(db, future.nextDate),
    runRecurringInvoices(db, future.nextDate),
  ]);
  expect(issued).toMatchObject({ id, status: "issued", version: version + 1 });
  expect(retry).toEqual(issued);
  expect(await execute(db, actor, readRecurringInvoice, key)).toMatchObject({
    version: template.version + 1,
    lastDate: future.nextDate,
    nextDate: "2032-03-01",
  });
  const { items } = await execute(db, actor, listInvoices, { organizationId });
  expect(items.map(({ number, variableSymbol }) => [number, variableSymbol]).sort()).toEqual([
    ["2032-001", "2032001"],
    ["2032-002", "2032002"],
  ]);
  const changes = await db
    .select({ id: invoiceChange.invoiceId, type: invoiceChange.type })
    .from(invoiceChange)
    .where(eq(invoiceChange.organizationId, organizationId));
  const receipts = changes.filter((change) => change.type === "issued");
  expect(receipts.map((row) => row.id).sort()).toEqual(items.map((row) => row.id).sort());
});

it("replays the last available number and blocks the next occurrence without advancing it", async () => {
  const { actor, input, key, organizationId, supplier } = await example();
  await execute(db, actor, updateSupplierSettings, { ...supplier, nextNumber: 999999 });
  const future = { ...input, nextDate: "2032-02-01" };
  const { invoice } = await execute(db, actor, previewRecurringInvoice, future);
  await execute(db, actor, saveRecurringInvoice, future);
  const request = {
    organizationId,
    id: randomUUID(),
    version: 0,
    requestId: randomUUID(),
    invoice,
  };
  const issued = await execute(db, actor, issueInvoice, request);
  expect(issued).toMatchObject({ number: "2032-999999", variableSymbol: "2032999999" });
  await runRecurringInvoices(db, future.nextDate);
  const blocked = await execute(db, actor, readRecurringInvoice, key);
  expect(blocked).toMatchObject({ status: "blocked", lastDate: null, nextDate: future.nextDate });
  await runRecurringInvoices(db, future.nextDate);
  expect(await execute(db, actor, readRecurringInvoice, key)).toEqual(blocked);
  expect(await execute(db, actor, issueInvoice, request)).toEqual(issued);
  expect((await execute(db, actor, listInvoices, { organizationId })).total).toBe(1);
});

it("skips paused dates, reports an inclusive forecast and rejects stale commands", async () => {
  const { actor, input, organizationId, key } = await example();
  const saved = await execute(db, actor, saveRecurringInvoice, {
    ...input,
    nextDate: "2032-02-01",
    monthEnd: true,
  });
  expect(saved.nextDate).toBe("2032-02-29");
  const summary = await execute(db, actor, listRecurringInvoices, {
    organizationId,
    search: "pekarna",
  });
  expect(summary).toMatchObject({
    activeCount: 1,
    forecast: {
      next30: { count: 1, netHalere: "80000" },
      total: { count: 2, netHalere: "160000" },
    },
  });
  const pause = { ...key, version: saved.version, action: "pause" };
  const paused = await execute(db, actor, changeRecurringInvoice, pause);
  expect(
    await execute(db, actor, previewRecurringInvoice, {
      ...input,
      version: paused.version,
      nextDate: "2032-01-31",
    })
  ).toMatchObject({ issuesOnSave: false });
  await expect(execute(db, actor, changeRecurringInvoice, pause)).rejects.toMatchObject({
    code: "conflict",
  });
  await runRecurringInvoices(db, "2032-03-10");
  expect(
    await execute(db, actor, listRecurringInvoices, { organizationId, search: "udrzba" })
  ).toMatchObject({ total: 1, activeCount: 0, forecast: { total: { count: 0 } } });
  vi.setSystemTime(new Date("2032-03-10T12:00Z"));
  await execute(db, actor, changeRecurringInvoice, {
    ...key,
    version: paused.version,
    action: "resume",
  });
  expect((await execute(db, actor, readRecurringInvoice, key)).nextDate).toBe("2032-03-31");
  await runRecurringInvoices(db, "2032-05-01");
  const list = await execute(db, actor, listInvoices, { organizationId });
  expect(list.items.map((row) => row.issueDate)).toEqual(["2032-03-31"]);
});

it("reports unexpected template errors without starving other profiles or duplicating successful issues on retry", async () => {
  const first = await example();
  const second = await example();
  for (const [profile, date] of [
    [first, "2032-02-01"],
    [second, "2032-02-02"],
  ] as const) {
    await execute(db, profile.actor, saveRecurringInvoice, {
      ...profile.input,
      nextDate: date,
      endDate: date,
    });
  }
  const where = eq(recurringInvoice.id, first.key.id);
  const [saved] = await db.select().from(recurringInvoice).where(where);
  const invoices = async ({ actor, organizationId }: typeof first) =>
    (await execute(db, actor, listInvoices, { organizationId })).items;
  // Simulate a persisted template no longer readable by the current schema.
  await db.update(recurringInvoice).set({ terms: {} }).where(where);
  try {
    await expect(runRecurringInvoices(db, "2032-02-02")).rejects.toThrow();
    expect(await invoices(first)).toHaveLength(0);
    expect(await invoices(second)).toHaveLength(1);
  } finally {
    await db.update(recurringInvoice).set({ terms: saved.terms }).where(where);
  }
  await runRecurringInvoices(db, "2032-02-02");
  expect(await invoices(first)).toHaveLength(1);
  expect(await invoices(second)).toHaveLength(1);
});

it("follows a renamed default on the recurring page without changing the saved template", async () => {
  const { actor, input, key, supplier } = await example();
  const template = await execute(db, actor, saveRecurringInvoice, {
    ...input,
    nextDate: "2032-02-01",
  });
  const number = supplier.bankAccount;
  const saved = await execute(db, actor, updateSupplierSettings, {
    ...supplier,
    bankAccountLabels: { [number]: "Provoz" },
  });
  const page = () => execute(db, actor, readRecurringPage, key);
  expect((await page()).namedAccount).toEqual({ number, label: "Provoz" });
  await execute(db, actor, updateSupplierSettings, {
    ...saved,
    bankAccountLabels: { [number]: "E-shop" },
  });
  expect((await page()).namedAccount).toEqual({ number, label: "E-shop" });
  expect(await execute(db, actor, readRecurringInvoice, key)).toEqual(template);
});

it("previews VAT changes and leaves a reversible warning before the worker runs", async () => {
  const profile = await example();
  const { actor, input, key, supplier, organizationId, other } = profile;
  const saved = await execute(db, actor, saveRecurringInvoice, {
    ...input,
    nextDate: "2032-02-01",
  });
  const preview = { organizationId, vatStatus: "nonpayer" as const };
  const reader = await delegateGrant(profile, ["invoice:read", "supplier:read"]);
  expect(await execute(db, reader, previewVatChange, preview)).toEqual({ drafts: 0, recurring: 1 });
  for (const scope of ["invoice:read", "supplier:read"]) {
    const limited = await delegateGrant(profile, [scope]);
    await expect(execute(db, limited, previewVatChange, preview)).rejects.toMatchObject({
      code: "access_denied",
    });
  }
  expect(await execute(db, actor, previewVatChange, preview)).toEqual({ drafts: 0, recurring: 1 });
  expect(await execute(db, actor, previewVatChange, { ...preview, organizationId: other })).toEqual(
    { drafts: 0, recurring: 0 }
  );
  const updated = await execute(db, actor, updateSupplierSettings, {
    ...supplier,
    vatStatus: "nonpayer",
    dic: "",
  });
  expect(await execute(db, actor, readRecurringInvoice, key)).toMatchObject({
    version: saved.version,
    nextDate: saved.nextDate,
    status: "active",
    problem: expect.stringMatching(/DPH/),
  });
  expect(await execute(db, actor, listRecurringInvoices, { organizationId })).toMatchObject({
    activeCount: 0,
    forecast: { total: { count: 0 } },
    items: [{ id: key.id, status: "active", problem: expect.stringMatching(/DPH/) }],
  });
  await execute(db, actor, updateSupplierSettings, { ...supplier, version: updated.version });
  expect(await execute(db, actor, readRecurringInvoice, key)).toEqual(saved);
  expect(await execute(db, actor, listRecurringInvoices, { organizationId })).toMatchObject({
    activeCount: 1,
    items: [{ id: key.id, status: "active", problem: null }],
  });
});

it("blocks an archived contact or changed VAT status without consuming a number or stopping other schedules", async () => {
  const { actor, input, key, buyer, supplier, organizationId } = await example();
  const future = { ...input, nextDate: "2032-02-01", endDate: "2032-02-01" };
  await execute(db, actor, saveRecurringInvoice, future);
  const second = await execute(db, actor, createCustomer, { organizationId, name: "Kavárna" });
  await execute(db, actor, saveRecurringInvoice, {
    ...future,
    id: randomUUID(),
    customerId: second.id,
  });
  await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: buyer.id,
    version: buyer.version,
    archived: true,
  });
  expect(await execute(db, actor, listRecurringInvoices, { organizationId })).toMatchObject({
    activeCount: 1,
    items: [
      { id: key.id, status: "active", problem: expect.stringMatching(/archivu/) },
      { status: "active" },
    ],
  });
  await runRecurringInvoices(db, "2032-02-01");
  const blocked = await execute(db, actor, readRecurringInvoice, key);
  expect(blocked.status).toBe("blocked");
  expect(blocked.problem).toMatch(/archivu/);
  const changed = await execute(db, actor, saveRecurringInvoice, {
    ...future,
    version: blocked.version,
    customerId: second.id,
  });
  expect(changed.status).toBe("active");
  await execute(db, actor, updateSupplierSettings, {
    ...supplier,
    nextNumber: 2,
    vatStatus: "nonpayer",
    dic: "",
  });
  await runRecurringInvoices(db, "2032-02-02");
  expect((await execute(db, actor, readRecurringInvoice, key)).problem).toMatch(/DPH/);
  expect(
    (await execute(db, actor, listInvoices, { organizationId })).items.map((item) => item.number)
  ).toEqual(["2032-001"]);
});

it("isolates profiles, permissions and schedule inputs", async () => {
  const ctx = await example();
  const { actor, organizationId, input, other, key } = ctx;
  const writer = await delegateGrant(ctx, ["invoice:write"]);
  await expect(execute(db, writer, saveRecurringInvoice, input)).rejects.toMatchObject({
    code: "access_denied",
  });
  await expect(
    execute(db, actor, saveRecurringInvoice, { ...input, organizationId: other })
  ).rejects.toMatchObject({ code: "not_found" });
  for (const changes of [
    { every: 0 },
    { every: 121 },
    { unit: "days", monthEnd: true },
    { items: [] },
    { items: [...input.items, { ...input.items[0], id: randomUUID(), priceHalere: -1 }] },
    { endDate: "2032-01-30" },
    { nextDate: "2032-01-30" },
    { dueDays: 366 },
    { sendEmail: true },
    { sendTime: "24:00" },
    { sendTime: "8:15" },
    { sendTime: "12:60" },
    { sendTime: "09:15:00" },
  ]) {
    await expect(
      execute(db, actor, previewRecurringInvoice, { ...input, ...changes })
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      execute(db, actor, saveRecurringInvoice, { ...input, ...changes })
    ).rejects.toMatchObject({ code: "invalid_input" });
  }
  const scheduler = await delegateGrant(ctx, ["invoice:recurring:write"]);
  const saved = await execute(db, scheduler, saveRecurringInvoice, {
    ...input,
    endDate: input.nextDate,
  });
  await expect(
    execute(db, actor, readRecurringInvoice, { ...key, organizationId: other })
  ).rejects.toMatchObject({ code: "not_found" });
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, ctx.memberId));
  expect((await execute(db, actor, listRecurringInvoices, { organizationId })).total).toBe(1);
  await expect(
    execute(db, actor, changeRecurringInvoice, { ...key, version: saved.version, action: "delete" })
  ).rejects.toMatchObject({ code: "access_denied" });
});

it("catches up one date per tick across New Year with fixed prices after catalog archival", async () => {
  const { actor, input, organizationId } = await example();
  const catalog = await execute(db, actor, createCatalogItem, {
    organizationId,
    name: "Servis",
    description: "",
    unit: "hod",
    priceHalere: 40000,
  });
  const scheduled = await execute(db, actor, saveRecurringInvoice, {
    ...input,
    nextDate: "2032-12-31",
    endDate: "2033-01-07",
    every: 7,
    unit: "days",
    items: [{ ...input.items[0], sourceId: catalog.id, sourceVersion: catalog.version }],
  });
  await execute(db, actor, setCatalogItemArchived, {
    organizationId,
    id: catalog.id,
    version: catalog.version,
    archived: true,
  });
  const history = () =>
    execute(db, actor, listInvoices, { organizationId, recurringId: scheduled.id });
  await runRecurringInvoices(db, "2033-01-15");
  expect((await history()).total).toBe(1);
  await runRecurringInvoices(db, "2033-01-15");
  await runRecurringInvoices(db, "2033-01-15");
  expect((await history()).items).toMatchObject([
    {
      issueDate: "2033-01-07",
      number: "2033-001",
      items: [{ priceHalere: 40000, name: "Servis – leden 2033" }],
    },
    {
      issueDate: "2032-12-31",
      number: "2032-001",
      items: [{ priceHalere: 40000, name: "Servis – prosinec 2032" }],
    },
  ]);
});
