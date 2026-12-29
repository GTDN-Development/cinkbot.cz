import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoiceDelivery, member, operationEvent } from "@cinkbot/db";
import { createCustomer, updateCustomer } from "../src/directory-operations.ts";
import type { InvoiceReminderForm } from "../src/invoice-email.ts";
import {
  enqueueScheduledInvoice,
  listInvoiceEmails,
  prepareInvoiceEmail,
  prepareInvoiceReminder,
  retryInvoiceEmail,
  scheduledMailProblem,
  sendInvoiceEmail,
  sendInvoiceReminder,
} from "../src/invoice-email-operations.ts";
import {
  correctInvoice,
  getIssuedRevision,
  issueCreditNote,
  issueInvoice,
  listInvoices,
  prepareInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { recordInvoicePayment, reverseInvoicePayment } from "../src/invoice-payment-operations.ts";
import { recordInvoiceBounce } from "../src/invoice-bounce.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const conflict = { code: "conflict" };
const invalid = { code: "invalid_input" };
const duplicate = { code: "duplicate" };
const denied = { code: "access_denied" };
const missing = { code: "not_found" };

beforeEach(() => {
  vi.stubEnv("INVOICE_MAIL_FROM", "mailer@example.test");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function example() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const settings = await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Školení"),
    ico: "01234567",
    street: "U Lesa 8",
    city: "Písek",
    postalCode: "397 01",
    email: "supplier@example.test",
  });
  const customer = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Pekárna",
    email: "billing@example.test",
  });
  const invoice = {
    ...(await execute(db, actor, prepareInvoice, { organizationId })),
    customer: copyCustomer(organizationId, customer),
    paymentMethod: "cash",
    issueDate: "2002-03-01",
    dueDate: "2002-03-15",
    items: [
      {
        id: randomUUID(),
        sourceId: null,
        sourceVersion: null,
        quantity: "1",
        vatRate: 0,
        name: "Přednáška",
        description: "",
        unit: "ks",
        priceHalere: 1234567,
      },
    ],
  };
  const key = { organizationId, id: randomUUID() };
  const issued = await execute(db, actor, issueInvoice, {
    ...key,
    invoice,
    version: 0,
    requestId: randomUUID(),
  });
  const { fromAddress, ...form } = await execute(db, actor, prepareInvoiceEmail, key);
  const command = { ...key, ...form, expectedFromAddress: fromAddress, requestId: randomUUID() };
  return { ...profile, key, settings, customer, invoice, issued, command, fromAddress };
}

function reminderRequest(key: { organizationId: string; id: string }, form: InvoiceReminderForm) {
  return {
    ...key,
    requestId: randomUUID(),
    version: form.version,
    paymentVersion: form.paymentVersion,
    outstandingHalere: form.outstandingHalere,
    lastReminderId: form.lastReminderId,
    expectedFromAddress: form.fromAddress,
    replyTo: form.replyTo,
    recipient: form.recipient,
    subject: form.subject,
    message: form.message,
  };
}

it("prepares the issued recipient with current profile defaults without queuing a delivery", async () => {
  const { actor, key, settings, customer, issued, command } = await example();
  expect(command.message).toContain(issued.number);
  const { archived: _, ...edit } = customer;
  await execute(db, actor, updateCustomer, { ...edit, email: "new@example.test" });
  const updated = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    email: "reply@example.test",
    emailTemplate: "{číslo} / {částka} / {splatnost} / {číslo}",
  });
  const prepared = await execute(db, actor, prepareInvoiceEmail, key);
  expect(prepared).toMatchObject({
    recipient: customer.email,
    replyTo: updated.email,
    version: issued.version,
    fromAddress: "mailer@example.test",
  });
  expect(prepared.subject).toContain(issued.number);
  expect(prepared.message.replace(/\s/g, " ")).toBe(
    issued.number + " / 12 345,67 Kč / 15. 3. 2002 / " + issued.number
  );
  await expect(execute(db, actor, sendInvoiceEmail, command)).rejects.toMatchObject(conflict);
  await execute(db, actor, updateSupplierSettings, { ...updated, email: "" });
  expect((await execute(db, actor, prepareInvoiceEmail, key)).replyTo).toBe(settings.email);
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [] });
});

it("expands separate invoice and reminder templates and preserves previously queued text", async () => {
  const { actor, key, settings, issued } = await example();
  const saved = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    emailSubject: "Doklad {číslo}",
    emailTemplate: "Fakturováno {částka}",
    reminderSubject: "Doplatit {částka}",
    reminderTemplate: "U faktury {číslo} po splatnosti {splatnost} zbývá {částka}.",
  });
  await execute(db, actor, recordInvoicePayment, {
    ...key,
    version: issued.version,
    paymentVersion: 0,
    requestId: randomUUID(),
    amountHalere: 1_200_000,
    paidOn: "2002-03-16",
    method: "cash",
  });
  const ordinary = await execute(db, actor, prepareInvoiceEmail, key);
  expect(ordinary.subject).toBe("Doklad " + issued.number);
  expect(ordinary.message.replace(/\s/g, " ")).toBe("Fakturováno 12 345,67 Kč");
  const reminder = await execute(db, actor, prepareInvoiceReminder, key);
  expect(reminder.subject.replace(/\s/g, " ")).toBe("Doplatit 345,67 Kč");
  expect(reminder.message.replace(/\s/g, " ")).toBe(
    "U faktury " + issued.number + " po splatnosti 15. 3. 2002 zbývá 345,67 Kč."
  );
  await execute(db, actor, sendInvoiceReminder, reminderRequest(key, reminder));
  await execute(db, actor, updateSupplierSettings, {
    ...saved,
    reminderSubject: "Nový předmět",
    reminderTemplate: "Nový text",
  });
  const history = await execute(db, actor, listInvoiceEmails, key);
  expect(history.items[0]).toMatchObject({ subject: reminder.subject, message: reminder.message });
});

it("requires a fresh original email after each credit, including full cancellation", async () => {
  const { actor, key, settings, issued } = await example();
  await execute(db, actor, updateSupplierSettings, {
    ...settings,
    emailSubject: "K úhradě {částka}",
    emailTemplate: "Zaplaťte prosím {částka}.",
  });
  async function prepare(id: string = key.id) {
    const { fromAddress, ...form } = await execute(db, actor, prepareInvoiceEmail, { ...key, id });
    return { ...key, id, ...form, expectedFromAddress: fromAddress, requestId: randomUUID() };
  }
  const credit = (paymentVersion: number, netHalere: number) =>
    execute(db, actor, issueCreditNote, {
      ...key,
      version: issued.version,
      paymentVersion,
      requestId: randomUUID(),
      reason: "Vrácení zboží",
      issueDate: "2002-04-04",
      taxDate: "",
      lines: [{ id: issued.items[0].id, netHalere }],
    });

  const original = await prepare();
  expect(original.message).toContain("Zaplaťte");
  const note = await credit(0, 100);
  await expect(execute(db, actor, sendInvoiceEmail, original)).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [] });
  const partial = await prepare();
  expect(partial.creditVersion).toBe(1);
  expect(partial.message).toContain("původní fakturu");
  expect(partial.subject).not.toContain("K úhradě");
  const receipt = await execute(db, actor, sendInvoiceEmail, partial);
  await credit(1, issued.totals.netHalere - 100);
  // A lost response must still resolve to the original receipt. A new send must not.
  expect(await execute(db, actor, sendInvoiceEmail, partial)).toEqual(receipt);
  await expect(
    execute(db, actor, sendInvoiceEmail, { ...partial, requestId: randomUUID() })
  ).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [receipt] });

  const cancelled = await prepare();
  expect(cancelled.creditVersion).toBe(2);
  expect(cancelled.message).not.toContain("Zaplaťte");
  const message = "Kopie pro účetní, faktura byla stornována.";
  expect(
    await execute(db, actor, sendInvoiceEmail, {
      ...cancelled,
      recipient: "accounting@example.test",
      message,
    })
  ).toMatchObject({ message });
  const corrective = await prepare(note.id);
  expect(corrective.message).toContain(issued.number);
  expect(corrective.message).not.toContain("Zaplaťte");
  expect(await execute(db, actor, sendInvoiceEmail, corrective)).toMatchObject({
    invoiceId: note.id,
    status: "queued",
  });
});

it("rejects unconfigured senders, forged headers and invalid messages", async () => {
  const { actor, key, command } = await example();
  for (const change of [
    { recipient: "one@example.test,two@example.test" },
    { recipient: "one@example.test\n" },
    { replyTo: "" },
    { subject: "Faktura\r\nBcc: other@example.test" },
    { subject: "x".repeat(201) },
    { message: "x\0y" },
    { message: " " },
    { message: "x".repeat(10001) },
    { fromAddress: "other@example.test" },
    { cc: "other@example.test" },
  ]) {
    await expect(
      execute(db, actor, sendInvoiceEmail, { ...command, ...change })
    ).rejects.toMatchObject(invalid);
  }
  vi.stubEnv("INVOICE_MAIL_FROM", "changed@example.test");
  await expect(execute(db, actor, sendInvoiceEmail, command)).rejects.toMatchObject(conflict);
  vi.stubEnv("INVOICE_MAIL_FROM", "invalid address");
  expect((await execute(db, actor, prepareInvoiceEmail, key)).fromAddress).toBe("");
  await expect(execute(db, actor, sendInvoiceEmail, command)).rejects.toMatchObject(invalid);
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [] });
});

async function jobs(deliveryId: string) {
  const { rows } = await db.execute(sql`
    select j.payload, j.max_attempts, meta.task_identifier
    from graphile_worker._private_jobs j join graphile_worker.jobs meta using (id)
    where j.payload->>'deliveryId' = ${deliveryId}::text
  `);
  return rows;
}

it("checks recipient, reply address and configured sender before scheduling mail", () => {
  const to = "billing@example.test";
  const replyTo = "supplier@example.test";
  expect(scheduledMailProblem(to, replyTo)).toBeNull();
  for (const invalid of ["", "invalid address", to + ",other@example.test", to + "\n"]) {
    expect(scheduledMailProblem(invalid, replyTo)).toContain("odběratele");
    expect(scheduledMailProblem(to, invalid)).toContain("odpovědi");
  }
  vi.stubEnv("INVOICE_MAIL_FROM", "");
  expect(scheduledMailProblem(to, replyTo)).toContain("Odesílání");
});

it("queues the scheduled PDF with the same template, receipt, job and audit as a reviewed send", async () => {
  const { actor, issued, settings, key, customer } = await example();
  await execute(db, actor, updateSupplierSettings, {
    ...settings,
    email: "reply@example.test",
    emailSubject: "Doklad {číslo}",
    emailTemplate: "{částka} do {splatnost}",
  });
  const prepared = await execute(db, actor, prepareInvoiceEmail, key);
  const audit = (id: string) =>
    db.select().from(operationEvent).where(eq(operationEvent.recordId, id));
  let abortedId = "";
  await expect(
    db.transaction(async (tx) => {
      abortedId = (await enqueueScheduledInvoice(tx, issued, actor.userId)).id;
      throw new Error("rollback");
    })
  ).rejects.toThrow("rollback");
  expect(await jobs(abortedId)).toEqual([]);
  expect(await audit(abortedId)).toEqual([]);
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [] });

  const receipt = await db.transaction((tx) => enqueueScheduledInvoice(tx, issued, actor.userId));
  expect(receipt).toMatchObject({
    ...prepared,
    actor: "Automaticky podle šablony",
    kind: "invoice",
    invoiceId: issued.id,
    recipient: customer.email,
    replyTo: "reply@example.test",
    subject: "Doklad " + issued.number,
    status: "queued",
  });
  expect(receipt.message.replace(/\s/g, " ")).toBe("12 345,67 Kč do 15. 3. 2002");
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [receipt] });
  expect(await jobs(receipt.id)).toEqual([
    {
      payload: { deliveryId: receipt.id },
      max_attempts: 5,
      task_identifier: "send_invoice_email",
    },
  ]);
  expect(await audit(receipt.id)).toMatchObject([
    {
      userId: actor.userId,
      organizationId: key.organizationId,
      surface: "scheduler",
      operation: "send_invoice_email",
    },
  ]);
});

it("rejects undeliverable scheduled mail including oversized expanded templates", async () => {
  const { actor, issued, settings, key } = await example();
  const schedule = (invoice = issued) =>
    db.transaction((tx) => enqueueScheduledInvoice(tx, invoice, actor.userId));
  await expect(schedule({ ...issued, customer: null })).rejects.toMatchObject(invalid);
  vi.stubEnv("INVOICE_MAIL_FROM", "invalid address");
  await expect(schedule()).rejects.toMatchObject(invalid);
  vi.stubEnv("INVOICE_MAIL_FROM", "mailer@example.test");
  await execute(db, actor, updateSupplierSettings, {
    ...settings,
    emailSubject: "{částka}".repeat(25),
  });
  await expect(schedule()).rejects.toMatchObject(invalid);
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [] });
});

it("queues only an opaque ID, rolls back with its receipt and deduplicates concurrent requests", async () => {
  const { actor, command, key } = await example();
  let abortedId = "";
  await expect(
    db.transaction(async (tx) => {
      abortedId = (await execute(tx, actor, sendInvoiceEmail, command)).id;
      throw new Error("rollback");
    })
  ).rejects.toThrow("rollback");
  expect(await jobs(abortedId)).toEqual([]);
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [] });

  const [delivery, replay] = await Promise.all([
    execute(db, actor, sendInvoiceEmail, command),
    execute(db, actor, sendInvoiceEmail, command),
  ]);
  expect(replay).toEqual(delivery);
  expect(delivery).toMatchObject({
    status: "queued",
    actor: "Test",
    startedAt: null,
    sentAt: null,
    retryOf: null,
  });
  expect(delivery).not.toHaveProperty("requestId");
  expect(delivery).not.toHaveProperty("requestHash");
  expect(await jobs(delivery.id)).toEqual([
    {
      payload: { deliveryId: delivery.id },
      max_attempts: 5,
      task_identifier: "send_invoice_email",
    },
  ]);
  await expect(
    execute(db, actor, sendInvoiceEmail, {
      ...command,
      subject: "Different",
    })
  ).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, sendInvoiceEmail, {
      ...command,
      requestId: randomUUID(),
      recipient: command.recipient.toUpperCase(),
    })
  ).rejects.toMatchObject(duplicate);
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [delivery] });
});

it("retries only a failed delivery, keeping the approved message and revision after correction", async () => {
  const { actor, command, key, issued, invoice, settings } = await example();
  const first = await execute(db, actor, sendInvoiceEmail, command);
  const retry = { ...key, requestId: randomUUID(), deliveryId: first.id };
  for (const status of ["queued", "sending", "sent", "unknown"] as const) {
    await db.update(invoiceDelivery).set({ status }).where(eq(invoiceDelivery.id, first.id));
    await expect(execute(db, actor, retryInvoiceEmail, retry)).rejects.toMatchObject(conflict);
  }
  await db
    .update(invoiceDelivery)
    .set({ status: "failed" })
    .where(eq(invoiceDelivery.id, first.id));
  const corrected = await execute(db, actor, correctInvoice, {
    ...key,
    version: issued.version,
    requestId: randomUUID(),
    invoice: { ...invoice, note: "Oprava" },
  });
  await expect(
    execute(db, actor, sendInvoiceEmail, { ...command, requestId: randomUUID() })
  ).rejects.toMatchObject(conflict);
  await execute(db, actor, updateSupplierSettings, { ...settings, email: "new@example.test" });
  const prior = await execute(db, actor, sendInvoiceEmail, command);
  expect(prior).toEqual({ ...first, status: "failed" });
  const next = await execute(db, actor, retryInvoiceEmail, retry);
  expect(next.id).not.toBe(first.id);
  expect(next).toEqual({ ...first, id: next.id, createdAt: next.createdAt, retryOf: first.id });
  expect(await getIssuedRevision(db, { ...key, version: next.version })).toEqual(issued);
  expect(await getIssuedRevision(db, key)).toEqual(corrected);
  await expect(getIssuedRevision(db, { ...key, version: 99 })).rejects.toMatchObject(missing);
  expect(await execute(db, actor, retryInvoiceEmail, retry)).toEqual(next);
  await db.update(invoiceDelivery).set({ status: "sent" }).where(eq(invoiceDelivery.id, next.id));
  await expect(
    execute(db, actor, retryInvoiceEmail, { ...retry, requestId: randomUUID() })
  ).rejects.toMatchObject(duplicate);
  expect((await execute(db, actor, listInvoiceEmails, key)).items).toEqual([
    { ...next, status: "sent" },
    prior,
  ]);
});

it("isolates profiles, forbids drafts and checks mail permissions on every attempt", async () => {
  const profile = await example();
  const { actor, key, invoice, other, command, memberId } = profile;
  const draft = { ...key, id: randomUUID() };
  await execute(db, actor, saveInvoiceDraft, {
    ...draft,
    invoice,
    version: 0,
    requestId: randomUUID(),
  });
  await expect(execute(db, actor, prepareInvoiceEmail, draft)).rejects.toMatchObject(conflict);
  await expect(execute(db, actor, prepareInvoiceReminder, draft)).rejects.toMatchObject(conflict);
  await expect(execute(db, actor, listInvoiceEmails, draft)).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, sendInvoiceEmail, { ...command, ...draft })
  ).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, sendInvoiceEmail, { ...command, organizationId: other })
  ).rejects.toMatchObject(missing);
  const writer = await delegateGrant(profile, ["invoice:write"]);
  const reader = await delegateGrant(profile, ["invoice:read"]);
  const history = await delegateGrant(profile, ["invoice:emails:read"]);
  const sender = await delegateGrant(profile, ["invoice:send"]);
  await expect(execute(db, writer, prepareInvoiceEmail, key)).rejects.toMatchObject(denied);
  await expect(execute(db, writer, sendInvoiceEmail, command)).rejects.toMatchObject(denied);
  await expect(execute(db, sender, listInvoiceEmails, key)).rejects.toMatchObject(denied);
  const delivery = await execute(db, sender, sendInvoiceEmail, command);
  expect(delivery.actor).toBe("Test · MCP");
  await expect(execute(db, reader, listInvoiceEmails, key)).rejects.toMatchObject(denied);
  await expect(execute(db, history, sendInvoiceEmail, command)).rejects.toMatchObject(denied);
  expect(await execute(db, history, listInvoiceEmails, key)).toEqual({ items: [delivery] });
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  await expect(execute(db, sender, sendInvoiceEmail, command)).rejects.toMatchObject(denied);
  expect(await execute(db, history, listInvoiceEmails, key)).toEqual({ items: [delivery] });
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [delivery] });
});

it("limits new deliveries per profile over a rolling 24-hour window", async () => {
  const { actor, key, command, fromAddress, issued } = await example();
  const reminder = reminderRequest(key, await execute(db, actor, prepareInvoiceReminder, key));
  const { id, expectedFromAddress: _, ...fields } = command;
  await db.insert(invoiceDelivery).values(
    Array.from({ length: 100 }, () => ({
      ...fields,
      invoiceId: id,
      requestId: randomUUID(),
      requestHash: "0".repeat(64),
      fromAddress,
      userId: actor.userId,
      surface: "ui",
      status: "sent" as const,
      sentAt: new Date(),
    }))
  );
  await expect(execute(db, actor, sendInvoiceEmail, command)).rejects.toMatchObject({
    code: "rate_limited",
  });
  await expect(execute(db, actor, sendInvoiceReminder, reminder)).rejects.toMatchObject({
    code: "rate_limited",
  });
  await expect(
    db.transaction((tx) => enqueueScheduledInvoice(tx, issued, actor.userId))
  ).rejects.toMatchObject({
    code: "rate_limited",
  });
  await db
    .update(invoiceDelivery)
    .set({ createdAt: sql`now() - interval '25 hours'` })
    .where(eq(invoiceDelivery.invoiceId, key.id));
  expect((await execute(db, actor, sendInvoiceEmail, command)).status).toBe("queued");
});

it("allows reminders only after the due date ends in Prague", async () => {
  const { actor, key, issued, customer, settings, fromAddress, command } = await example();
  const prepare = () => execute(db, actor, prepareInvoiceReminder, key);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2002-03-15T22:59:59Z"));
  await expect(prepare()).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, sendInvoiceReminder, {
      ...command,
      paymentVersion: 0,
      outstandingHalere: issued.totals.grossHalere,
      lastReminderId: null,
    })
  ).rejects.toMatchObject(conflict);
  vi.setSystemTime(new Date("2002-03-15T23:00:00Z"));
  const form = await prepare();
  expect(form).toMatchObject({
    version: issued.version,
    recipient: customer.email,
    replyTo: settings.email,
    fromAddress,
    outstandingHalere: 1234567,
    paymentVersion: 0,
    lastReminderId: null,
    lastReminderAt: null,
    lastReminderStatus: null,
    reminderCount: 0,
  });
  expect(form.subject).toContain(issued.number);
  expect(form.message.replace(/\s/g, " ")).toContain("15. 3. 2002 zbývá uhradit 12 345,67 Kč");
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [] });
});

it("checks the reviewed ledger after settlement and reversal, and requests only the unpaid amount", async () => {
  const { actor, key, issued } = await example();
  const prepare = () => execute(db, actor, prepareInvoiceReminder, key);
  const review = await prepare();
  const payment = {
    ...key,
    version: issued.version,
    paymentVersion: 0,
    requestId: randomUUID(),
    amountHalere: review.outstandingHalere,
    paidOn: "2002-03-16",
    method: "cash",
  };
  const full = await execute(db, actor, recordInvoicePayment, payment);
  await expect(prepare()).rejects.toMatchObject(conflict);
  const stale = reminderRequest(key, review);
  await expect(execute(db, actor, sendInvoiceReminder, stale)).rejects.toMatchObject(conflict);

  await execute(db, actor, reverseInvoicePayment, {
    ...key,
    version: issued.version,
    paymentVersion: 1,
    paymentId: full.id,
    requestId: randomUUID(),
  });
  expect(await prepare()).toMatchObject({
    paymentVersion: 2,
    outstandingHalere: payment.amountHalere,
  });
  await expect(execute(db, actor, sendInvoiceReminder, stale)).rejects.toMatchObject(conflict);

  await execute(db, actor, recordInvoicePayment, {
    ...payment,
    paymentVersion: 2,
    amountHalere: payment.amountHalere - 1,
    requestId: randomUUID(),
  });
  const partial = await prepare();
  expect(partial.message.replace(/\s/g, " ")).toContain("0,01 Kč");
  const command = reminderRequest(key, partial);
  await expect(
    execute(db, actor, sendInvoiceReminder, { ...command, outstandingHalere: 2 })
  ).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, sendInvoiceReminder, command)).toMatchObject({
    kind: "reminder",
    paymentVersion: 3,
    outstandingHalere: 1,
    message: partial.message,
  });
});

it("requires a fresh reminder review after an invoice correction at the same price", async () => {
  const { actor, key, issued, invoice } = await example();
  const form = await execute(db, actor, prepareInvoiceReminder, key);
  await execute(db, actor, correctInvoice, {
    ...key,
    invoice: { ...invoice, note: "Oprava" },
    version: issued.version,
    requestId: randomUUID(),
  });
  await expect(
    execute(db, actor, sendInvoiceReminder, reminderRequest(key, form))
  ).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, listInvoiceEmails, key)).toEqual({ items: [] });
});

it("deduplicates reminders, invalidates older reviews and counts only successful reminders", async () => {
  const { actor, key, command } = await example();
  const email = await execute(db, actor, sendInvoiceEmail, command);
  await db.update(invoiceDelivery).set({ status: "sent" }).where(eq(invoiceDelivery.id, email.id));
  const prepare = () => execute(db, actor, prepareInvoiceReminder, key);
  const initial = await prepare();
  expect(initial).toMatchObject({ lastReminderId: null, reminderCount: 0 });
  const request = reminderRequest(key, initial);
  const send = () => execute(db, actor, sendInvoiceReminder, request);
  const [first, replay] = await Promise.all([send(), send()]);
  expect(replay).toEqual(first);
  expect(await jobs(first.id)).toHaveLength(1);
  await expect(
    execute(db, actor, sendInvoiceReminder, { ...request, message: "Other" })
  ).rejects.toMatchObject(conflict);
  for (const status of ["queued", "sending"] as const) {
    await db.update(invoiceDelivery).set({ status }).where(eq(invoiceDelivery.id, first.id));
    const pending = await prepare();
    expect(pending).toMatchObject({
      lastReminderId: first.id,
      lastReminderStatus: status,
      reminderCount: 0,
    });
    await expect(
      execute(db, actor, sendInvoiceReminder, {
        ...reminderRequest(key, pending),
        recipient: "other@example.test",
      })
    ).rejects.toMatchObject(duplicate);
  }

  const sentAt = new Date();
  await db
    .update(invoiceDelivery)
    .set({ status: "sent", sentAt })
    .where(eq(invoiceDelivery.id, first.id));
  expect(await send()).toMatchObject({ id: first.id, status: "sent" });
  await expect(
    execute(db, actor, sendInvoiceReminder, reminderRequest(key, initial))
  ).rejects.toMatchObject(conflict);
  const next = await prepare();
  expect(next).toMatchObject({
    lastReminderId: first.id,
    lastReminderAt: sentAt.toISOString(),
    lastReminderStatus: "sent",
    reminderCount: 1,
  });
  const second = await execute(db, actor, sendInvoiceReminder, reminderRequest(key, next));
  expect(second.id).not.toBe(first.id);
  await db
    .update(invoiceDelivery)
    .set({ status: "failed" })
    .where(eq(invoiceDelivery.id, second.id));
  expect(await prepare()).toMatchObject({
    lastReminderId: second.id,
    lastReminderStatus: "failed",
    reminderCount: 1,
  });
  expect((await execute(db, actor, listInvoiceEmails, key)).items.map((item) => item.id)).toEqual([
    second.id,
    first.id,
    email.id,
  ]);
});

it("isolates reminder access by profile and scope, and never retries a reminder as a PDF", async () => {
  const profile = await example();
  const { actor, key, other, memberId } = profile;
  const sender = await delegateGrant(profile, ["invoice:send"]);
  const reminder = await delegateGrant(profile, ["invoice:remind"]);
  const request = reminderRequest(key, await execute(db, reminder, prepareInvoiceReminder, key));
  await expect(execute(db, sender, prepareInvoiceReminder, key)).rejects.toMatchObject(denied);
  await expect(execute(db, sender, sendInvoiceReminder, request)).rejects.toMatchObject(denied);
  await expect(
    execute(db, actor, prepareInvoiceReminder, { ...key, organizationId: other })
  ).rejects.toMatchObject(missing);
  await expect(
    execute(db, actor, sendInvoiceReminder, { ...request, organizationId: other })
  ).rejects.toMatchObject(missing);
  const first = await execute(db, reminder, sendInvoiceReminder, request);
  expect(first.actor).toBe("Test · MCP");
  await db
    .update(invoiceDelivery)
    .set({ status: "failed" })
    .where(eq(invoiceDelivery.id, first.id));
  const retry = { ...key, deliveryId: first.id, requestId: randomUUID() };
  await expect(execute(db, sender, retryInvoiceEmail, retry)).rejects.toMatchObject(conflict);
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  await expect(execute(db, reminder, prepareInvoiceReminder, key)).rejects.toMatchObject(denied);
  await expect(execute(db, reminder, sendInvoiceReminder, request)).rejects.toMatchObject(denied);
});

it("shows the most recent unresolved delivery problem across invoice emails and reminders", async () => {
  const { actor, key, command, organizationId } = await example();
  const request = reminderRequest(key, await execute(db, actor, prepareInvoiceReminder, key));
  const reminder = await execute(db, actor, sendInvoiceReminder, request);
  await db
    .update(invoiceDelivery)
    .set({ status: "failed", createdAt: new Date("2002-04-01T10:00:00Z") })
    .where(eq(invoiceDelivery.id, reminder.id));
  const invoice = await execute(db, actor, sendInvoiceEmail, command);
  await db
    .update(invoiceDelivery)
    .set({ status: "unknown" })
    .where(eq(invoiceDelivery.id, invoice.id));
  const list = async () => (await execute(db, actor, listInvoices, { organizationId })).items[0];
  expect((await list()).emailProblem).toEqual({ kind: "invoice", status: "unknown" });

  await execute(db, actor, sendInvoiceEmail, { ...command, requestId: randomUUID() });
  expect((await list()).emailProblem).toEqual({ kind: "reminder", status: "failed" });
});

it("records verified permanent bounces once, preserves handoff and clears the list warning on a new send", async () => {
  const { actor, key, command, organizationId } = await example();
  const first = await execute(db, actor, sendInvoiceEmail, command);
  const messageId = "<" + first.id + "@example.test>";
  expect(await recordInvoiceBounce(db, messageId)).toBe(false);
  const sentAt = new Date();
  await db
    .update(invoiceDelivery)
    .set({ status: "sent", sentAt })
    .where(eq(invoiceDelivery.id, first.id));
  for (const invalid of [
    "",
    "<bad@example.test>",
    "<" + first.id + "@invalid.test>",
    messageId + "\n" + messageId,
  ]) {
    expect(await recordInvoiceBounce(db, invalid)).toBe(false);
  }
  expect(await recordInvoiceBounce(db, messageId)).toBe(true);
  const history = async () => (await execute(db, actor, listInvoiceEmails, key)).items;
  const [bounced] = await history();
  expect(bounced).toMatchObject({
    status: "bounced",
    sentAt: sentAt.toISOString(),
    bouncedAt: expect.any(String),
  });
  expect(await recordInvoiceBounce(db, messageId)).toBe(true);
  expect(await history()).toEqual([bounced]);
  const list = async () => (await execute(db, actor, listInvoices, { organizationId })).items[0];
  expect((await list()).emailProblem).toEqual({ kind: "invoice", status: "bounced" });
  await expect(
    execute(db, actor, retryInvoiceEmail, { ...key, requestId: randomUUID(), deliveryId: first.id })
  ).rejects.toMatchObject(conflict);
  const next = await execute(db, actor, sendInvoiceEmail, {
    ...command,
    requestId: randomUUID(),
    recipient: "new@example.test",
  });
  expect(await list()).not.toHaveProperty("emailProblem");
  expect(await history()).toEqual([next, bounced]);
});
