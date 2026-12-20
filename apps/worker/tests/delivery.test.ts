import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { invoiceDelivery } from "@cinkbot/db";
import {
  createCustomer,
  correctInvoice,
  execute,
  issueInvoice,
  prepareInvoice,
  sendInvoiceEmail,
  updateSupplierSettings,
} from "@cinkbot/core";
import { copyCustomer } from "@cinkbot/core/invoice";
import { defaultSupplierSettings } from "@cinkbot/core/supplier";
import { db, fixture } from "../../../packages/core/tests/profile-fixture.ts";
import { deliverInvoice, recoverInterrupted, type Transport } from "../src/delivery.ts";
import { smtpFailure, smtpSettings } from "../src/smtp.ts";

async function queued() {
  const { actor, organizationId } = await fixture();
  const replyTo = "supplier@example.test";
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Školení"),
    email: replyTo,
    ico: "12345678",
    street: "U Lesa 1",
    city: "Plzeň",
    postalCode: "301 00",
  });
  const customer = await execute(db, actor, createCustomer, { organizationId, name: "Studio" });
  const initial = await execute(db, actor, prepareInvoice, { organizationId });
  const invoice = {
    ...initial,
    paymentMethod: "cash" as const,
    customer: copyCustomer(organizationId, customer),
    items: [
      {
        id: randomUUID(),
        name: "Kurz",
        quantity: "2",
        unit: "h",
        description: "",
        priceHalere: 60000,
        vatRate: 0,
        sourceId: null,
        sourceVersion: null,
      },
    ],
  };
  const id = randomUUID();
  await execute(db, actor, issueInvoice, {
    id,
    organizationId,
    version: 0,
    invoice,
    requestId: randomUUID(),
  });
  const delivery = await execute(db, actor, sendInvoiceEmail, {
    organizationId,
    id,
    expectedFromAddress: process.env.INVOICE_MAIL_FROM!,
    replyTo,
    version: 1,
    requestId: randomUUID(),
    recipient: "customer@example.test",
    subject: "Faktura",
    message: "Dobrý den",
  });
  const render = vi.fn<Transport["render"]>(async () => Buffer.from("PDF"));
  const send = vi.fn<Transport["send"]>(async () => "sent");
  const transport = { render, send, from: delivery.fromAddress };
  const run = (last = false) => deliverInvoice(db, delivery.id, transport, last);
  const read = async () =>
    (await db.select().from(invoiceDelivery).where(eq(invoiceDelivery.id, delivery.id)))[0];
  return { actor, id, organizationId, delivery, invoice, read, run, transport, render, send };
}

it("sends the approved revision once even after a later edit and concurrent job replays", async () => {
  const { actor, id, organizationId, invoice, delivery, run, send, read } = await queued();
  await execute(db, actor, correctInvoice, {
    id,
    organizationId,
    version: 1,
    requestId: randomUUID(),
    invoice: { ...invoice, items: [{ ...invoice.items[0], priceHalere: 30000 }] },
  });
  await Promise.all([run(), run()]);
  await run();
  expect(send).toHaveBeenCalledTimes(1);
  const [email, version] = send.mock.calls[0];
  expect(email).toMatchObject({
    recipient: delivery.recipient,
    subject: delivery.subject,
    replyTo: delivery.replyTo,
  });
  expect(version).toMatchObject({ version: 1, totals: { grossHalere: 120000 } });
  expect(await read()).toMatchObject({ status: "sent", sentAt: expect.any(Date) });
});

it("retries before SMTP acceptance and gives up cleanly on the last attempt", async () => {
  const { run, read, render, send } = await queued();
  render.mockRejectedValueOnce(new Error("private renderer failure"));
  await expect(run()).rejects.toThrow("Invoice attachment is unavailable.");
  expect(send).not.toHaveBeenCalled();
  expect((await read()).status).toBe("queued");
  send.mockResolvedValue("retry");
  await expect(run()).rejects.toThrow("Temporary SMTP rejection.");
  expect((await read()).status).toBe("queued");
  await run(true);
  await run();
  expect(await read()).toMatchObject({ status: "failed", sentAt: null });
  expect(send).toHaveBeenCalledTimes(2);
});

it("does not automatically repeat an uncertain handoff or a permanent rejection", async () => {
  const { run, read, send } = await queued();
  send.mockRejectedValueOnce(new Error("connection interrupted"));
  await run();
  await run();
  expect((await read()).status).toBe("unknown");
  expect(send).toHaveBeenCalledTimes(1);
  const rejected = await queued();
  rejected.send.mockResolvedValue("failed");
  await rejected.run();
  await rejected.run();
  expect((await rejected.read()).status).toBe("failed");
  expect(rejected.send).toHaveBeenCalledTimes(1);
});

it("recovers interrupted sends without replaying them or disturbing fresh handoffs", async () => {
  const { delivery, run, read, send } = await queued();
  const claim = (startedAt: Date) =>
    db
      .update(invoiceDelivery)
      .set({ status: "sending", startedAt })
      .where(eq(invoiceDelivery.id, delivery.id));
  await claim(new Date());
  await recoverInterrupted(db);
  expect((await read()).status).toBe("sending");
  await claim(new Date(Date.now() - 11 * 60 * 1000));
  await recoverInterrupted(db);
  await run();
  expect((await read()).status).toBe("unknown");
  expect(send).not.toHaveBeenCalled();
});

it("does not send if the configured sender changed since approval", async () => {
  const { run, read, transport, send } = await queued();
  transport.from = "other@example.test";
  await run();
  expect((await read()).status).toBe("failed");
  expect(send).not.toHaveBeenCalled();
});

it("releases a stranded queue entry only after its job is no longer runnable", async () => {
  const { delivery, read } = await queued();
  await db
    .update(invoiceDelivery)
    .set({ createdAt: new Date(Date.now() - 11 * 60 * 1000) })
    .where(eq(invoiceDelivery.id, delivery.id));
  await recoverInterrupted(db);
  expect((await read()).status).toBe("queued");
  await db.execute(sql`select graphile_worker.remove_job(${"invoice-email:" + delivery.id})`);
  await recoverInterrupted(db);
  expect((await read()).status).toBe("failed");
});

it("requires a protected SMTP connection outside the local capture service", () => {
  expect(smtpSettings({ SMTP_HOST: "127.0.0.1", SMTP_PORT: "51025" })).toMatchObject({
    ignoreTLS: true,
  });
  expect(smtpSettings({ SMTP_HOST: "mail.example.test" })).toMatchObject({
    requireTLS: true,
    ignoreTLS: false,
  });
  expect(smtpSettings({ SMTP_HOST: "mail.example.test", SMTP_PORT: "465" })).toMatchObject({
    secure: true,
  });
  expect(() => smtpSettings({ SMTP_HOST: "mail.example.test", SMTP_USER: "user" })).toThrow();
  expect(() => smtpSettings({})).toThrow();
  expect(smtpFailure({ responseCode: 451 })).toBe("retry");
  expect(smtpFailure({ responseCode: 550 })).toBe("failed");
  expect(smtpFailure({ code: "ETIMEDOUT", command: "CONN", timeoutType: "CONNECT_TIMEOUT" })).toBe(
    "retry"
  );
  expect(smtpFailure({ code: "ETIMEDOUT", command: "CONN", timeoutType: "SOCKET_TIMEOUT" })).toBe(
    "unknown"
  );
  expect(smtpFailure({ code: "ESOCKET", command: "CONN" })).toBe("unknown");
});
