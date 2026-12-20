import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoiceDelivery, member } from "@cinkbot/db";
import { createCustomer, updateCustomer } from "../src/directory-operations.ts";
import {
  listInvoiceEmails,
  prepareInvoiceEmail,
  retryInvoiceEmail,
  sendInvoiceEmail,
} from "../src/invoice-email-operations.ts";
import {
  correctInvoice,
  getIssuedRevision,
  issueInvoice,
  prepareInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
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
  const { actor, key, command, fromAddress } = await example();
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
  await db
    .update(invoiceDelivery)
    .set({ createdAt: sql`now() - interval '25 hours'` })
    .where(eq(invoiceDelivery.invoiceId, key.id));
  expect((await execute(db, actor, sendInvoiceEmail, command)).status).toBe("queued");
});
