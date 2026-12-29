import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { eq, sql, type SQL } from "drizzle-orm";
import { runOnce, type Job } from "graphile-worker";
import { invoiceDelivery } from "@cinkbot/db";
import {
  applyInvoiceRenumbering,
  createCustomer,
  correctInvoice,
  enqueueScheduledInvoice,
  execute,
  importInvoice,
  issueInvoice,
  issueCreditNote,
  prepareInvoice,
  prepareInvoiceEmail,
  prepareInvoiceReminder,
  previewInvoiceRenumbering,
  readInvoice,
  readSupplierSettings,
  recordInvoicePayment,
  retryInvoiceEmail,
  reverseInvoicePayment,
  saveInvoiceNote,
  sendInvoiceEmail,
  sendInvoiceReminder,
  setInvoiceLock,
  updateSupplierSettings,
} from "@cinkbot/core";
import { copyCustomer } from "@cinkbot/core/invoice";
import { defaultSupplierSettings } from "@cinkbot/core/supplier";
import { db, fixture } from "../../../packages/core/tests/profile-fixture.ts";
import { captureSmtp } from "../../../packages/core/tests/smtp-fixture.ts";
import { deliverInvoice, recoverInterrupted, type Transport } from "../src/delivery.ts";
import { mailTransport, smtpFailure, smtpSettings } from "../src/smtp.ts";

const pdfBytes = (text = "") => Buffer.from("%PDF-1.7\n" + text + "\n%%EOF\n");

async function readJob(deliveryId: string) {
  const { rows } = await db.execute<
    Pick<Job, "id" | "attempts" | "max_attempts" | "locked_by">
  >(sql`
    select id, attempts, max_attempts, locked_by from graphile_worker.jobs
    where key = ${"invoice-email:" + deliveryId}
  `);
  return rows[0];
}

// Put just this job in the past. Graphile claims it with the simulated clock,
// while recovery uses PostgreSQL time and sees an abandoned lock immediately.
async function withStaleJob(
  deliveryId: string,
  attempts: number,
  handle: (job: Job) => Promise<void>
) {
  const { id } = await readJob(deliveryId);
  await db.execute(sql`
    select graphile_worker.reschedule_jobs(
      array[${id}::bigint], run_at := '2020-01-01'::timestamptz, attempts := ${attempts}
    )
  `);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2020-01-02T12:00:00Z"));
  const tasks: Promise<void>[] = [];
  try {
    await runOnce({
      pgPool: db.$client,
      concurrency: 1,
      noHandleSignals: true,
      useNodeTime: true,
      // Only the batched paths drain pending acknowledgements on shutdown.
      preset: { worker: { completeJobBatchDelay: 0, failJobBatchDelay: 0 } },
      taskList: {
        async send_invoice_email(payload, { job }) {
          async function check() {
            expect(job.id).toBe(id);
            expect(payload).toEqual({ deliveryId });
            await handle(job);
          }
          const task = check();
          tasks.push(task);
          await task;
        },
      },
    });
    // Graphile handles task errors internally. Propagate them to Vitest too.
    await Promise.all(tasks);
    expect(tasks).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
}

async function queued(
  kind: "invoice" | "reminder" | "scheduled" = "invoice",
  paidHalere = 0,
  originalNumber?: string
) {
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
  const customer = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Studio",
    email: kind === "scheduled" ? "customer@example.test" : "",
  });
  const initial = await execute(db, actor, prepareInvoice, { organizationId });
  const invoice = {
    ...initial,
    issueDate: "2002-03-01",
    dueDate: "2002-03-15",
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
  const write = { id, organizationId, version: 0, invoice, requestId: randomUUID() };
  const issued = originalNumber
    ? await execute(db, actor, importInvoice, {
        ...write,
        source: "archivace",
        externalId: "private-import-id",
        number: originalNumber,
        variableSymbol: "0000123",
        tags: [{ name: "private-tag" }],
      })
    : await execute(db, actor, issueInvoice, write);
  const payment = {
    organizationId,
    id,
    requestId: randomUUID(),
    version: 1,
    paymentVersion: 0,
    amountHalere: paidHalere,
    paidOn: "2002-03-22",
    method: "bank",
    note: "",
  };
  if (paidHalere) await execute(db, actor, recordInvoicePayment, payment);
  const request = {
    organizationId,
    id,
    expectedFromAddress: process.env.INVOICE_MAIL_FROM!,
    replyTo,
    version: 1,
    requestId: randomUUID(),
    recipient: "customer@example.test",
  };
  async function queue() {
    if (kind === "scheduled")
      return db.transaction((tx) => enqueueScheduledInvoice(tx, issued, actor.userId));
    if (kind === "invoice")
      return execute(db, actor, sendInvoiceEmail, {
        ...request,
        subject: "Faktura",
        message: "Dobrý den",
      });
    const form = await execute(db, actor, prepareInvoiceReminder, { organizationId, id });
    return execute(db, actor, sendInvoiceReminder, {
      ...request,
      subject: form.subject,
      message: form.message,
      paymentVersion: form.paymentVersion,
      outstandingHalere: form.outstandingHalere,
      lastReminderId: form.lastReminderId,
    });
  }
  const delivery = await queue();
  const render = vi.fn<Transport["render"]>(async () => pdfBytes());
  const send = vi.fn<Transport["send"]>(async () => "sent");
  const transport = { render, send, from: delivery.fromAddress };
  const run = async (last = false, via: Transport = transport) => {
    const job = await readJob(delivery.id);
    if (last) {
      job.attempts = job.max_attempts;
      await db.execute(sql`
        select graphile_worker.reschedule_jobs(array[${job.id}::bigint], attempts := ${job.attempts})
      `);
    }
    return deliverInvoice(db, delivery.id, via, job);
  };
  const read = async () =>
    (await db.select().from(invoiceDelivery).where(eq(invoiceDelivery.id, delivery.id)))[0];
  const credit = (netHalere: number, paymentVersion = 0) =>
    execute(db, actor, issueCreditNote, {
      organizationId,
      id,
      requestId: randomUUID(),
      version: 1,
      paymentVersion,
      issueDate: "2002-03-22",
      taxDate: "",
      reason: "Vrácení zboží",
      lines: [{ id: invoice.items[0].id, netHalere }],
    });
  return {
    actor,
    id,
    organizationId,
    delivery,
    invoice,
    payment,
    credit,
    read,
    run,
    transport,
    render,
    send,
  };
}

it.each(["invoice", "scheduled", "reminder"] as const)(
  "sends the %s from the invoice address with replies to the supplier",
  async (kind) => {
    const { commands, message } = await captureSmtp(async () => {
      const { run, render } = await queued(kind);
      await run(false, { ...mailTransport(process.env), render });
    });
    expect(commands).toContain("MAIL FROM:<invoices@example.test>");
    expect(commands).toContain("RCPT TO:<customer@example.test>");
    const headers = message.split("\n\n")[0].replace(/\n[ \t]+/g, " ");
    expect(headers).toMatch(/^From: .*<invoices@example\.test>/m);
    expect(headers).toMatch(/^Reply-To: .*<supplier@example\.test>/m);
    expect(message).not.toContain("notifications@example.test");
    expect(message).not.toContain("support@example.test");
    if (kind !== "reminder") {
      expect(message).toContain("application/pdf");
      expect(message).toContain(pdfBytes().toString("base64"));
    }
  }
);

it.each(["invoice", "reminder"] as const)(
  "keeps import metadata out of the %s transport and uses a safe attachment name",
  async (kind) => {
    const { message } = await captureSmtp(async () => {
      const { run, render } = await queued(kind, 0, "FB2002/001");
      const transport = mailTransport(process.env);
      const send = vi.fn(transport.send);
      await run(false, { ...transport, send, render });
      expect(send.mock.calls[0][1]).toMatchObject({
        number: "FB2002/001",
        variableSymbol: "0000123",
      });
      expect(JSON.stringify([render.mock.calls, send.mock.calls])).not.toMatch(
        /importedFrom|private-import-id|private-tag/
      );
    });
    if (kind === "invoice") expect(message).toContain("faktura-FB2002-001.pdf");
    else expect(message).not.toContain("application/pdf");
  }
);

it.each(["invoice", "reminder"] as const)(
  "keeps a later internal note out of the PDF renderer and %s message after locking",
  async (kind) => {
    const { actor, id, organizationId, run, render, send } = await queued(kind);
    const text = "Soukromá poznámka pro kolegy";
    await execute(db, actor, setInvoiceLock, {
      id,
      organizationId,
      version: 1,
      locked: true,
      lockVersion: 0,
      requestId: randomUUID(),
    });
    await execute(db, actor, saveInvoiceNote, {
      id,
      organizationId,
      noteId: randomUUID(),
      text,
      version: 0,
    });
    await run();
    expect(send).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(kind === "invoice" ? 1 : 0);
    expect(JSON.stringify(render.mock.calls)).not.toContain(text);
    expect(JSON.stringify(send.mock.calls)).not.toContain(text);
  }
);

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
  expect(send.mock.calls[0][2]).toEqual(pdfBytes());
  expect(await read()).toMatchObject({ status: "sent", sentAt: expect.any(Date) });
});

it("renders and sends the approved number and variable symbol after renumbering a queued invoice", async () => {
  const { actor, id, organizationId, run, render, send, read } = await queued();
  const approved = { id, version: 1, number: "2002-001", variableSymbol: "2002001" };
  const change = { id, number: "FB202501", variableSymbol: "0000123" };
  const input = { organizationId, changes: [change] };
  const { approval } = await execute(db, actor, previewInvoiceRenumbering, input);
  expect(approval).toBeTruthy();
  await execute(db, actor, applyInvoiceRenumbering, { ...input, approval });
  const latest = await execute(db, actor, readInvoice, { organizationId, id });
  expect(latest.invoice).toMatchObject({ ...change, version: 2 });

  render.mockImplementation(async ({ number, variableSymbol }) =>
    pdfBytes(`${number} VS ${variableSymbol}`)
  );
  await run();
  expect(render).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(approved));
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ version: 1 }),
    expect.objectContaining(approved),
    pdfBytes("2002-001 VS 2002001")
  );
  expect(await read()).toMatchObject({ status: "sent", version: 1 });
});

it("sends a reminder for the remaining amount only once without rendering or attaching the invoice", async () => {
  const { run, send, read, render } = await queued("reminder", 40000);
  await Promise.all([run(), run()]);
  expect(render).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
  const [delivery, , pdf] = send.mock.calls[0];
  expect(delivery).toMatchObject({ kind: "reminder", outstandingHalere: 80000, paymentVersion: 1 });
  expect(pdf).toBeNull();
  expect(await read()).toMatchObject({ status: "sent", sentAt: expect.any(Date) });
});

it.each([40000, 120000])(
  "cancels a queued reminder after a payment of %i haléře",
  async (amountHalere) => {
    const { actor, run, send, read, payment } = await queued("reminder");
    await execute(db, actor, recordInvoicePayment, { ...payment, amountHalere });
    await run();
    expect(send).not.toHaveBeenCalled();
    expect(await read()).toMatchObject({ status: "cancelled", startedAt: null, sentAt: null });
  }
);

it("cancels a queued reminder after a partial credit, even when the revision is unchanged", async () => {
  const { credit, run, send, read } = await queued("reminder");
  await credit(1);
  await run();
  expect(send).not.toHaveBeenCalled();
  expect(await read()).toMatchObject({ status: "cancelled", startedAt: null, sentAt: null });
});

it("rechecks the payment version before retrying SMTP even if the balance is restored", async () => {
  const { actor, id, organizationId, run, send, read, payment } = await queued("reminder");
  send.mockResolvedValueOnce("retry");
  await expect(run()).rejects.toThrow("Temporary SMTP rejection.");
  const entry = await execute(db, actor, recordInvoicePayment, { ...payment, amountHalere: 60000 });
  await execute(db, actor, reverseInvoicePayment, {
    organizationId,
    id,
    paymentId: entry.id,
    requestId: randomUUID(),
    version: 1,
    paymentVersion: 1,
  });
  await run();
  expect(send).toHaveBeenCalledTimes(1);
  expect(await read()).toMatchObject({ status: "cancelled", startedAt: null, sentAt: null });
});

it("cancels a reminder when the approved invoice changes without changing the amount", async () => {
  const { actor, id, organizationId, invoice, run, send, read } = await queued("reminder");
  await execute(db, actor, correctInvoice, {
    organizationId,
    id,
    version: 1,
    requestId: randomUUID(),
    invoice: { ...invoice, note: "Jiné místo plnění" },
  });
  await run();
  expect(send).not.toHaveBeenCalled();
  expect((await read()).status).toBe("cancelled");
});

it("cancels a reminder when the supplier changes the approved reply address", async () => {
  const { actor, organizationId, run, send, read } = await queued("reminder");
  const settings = await execute(db, actor, readSupplierSettings, { organizationId });
  await execute(db, actor, updateSupplierSettings, { ...settings, email: "billing@example.test" });
  await run();
  expect(send).not.toHaveBeenCalled();
  expect((await read()).status).toBe("cancelled");
});

it("never hands a truncated or non-PDF response to SMTP, even on the last attempt", async () => {
  const { run, read, render, send } = await queued();
  render
    .mockResolvedValueOnce(Buffer.from("%PDF-1.7\npartial"))
    .mockResolvedValueOnce(Buffer.from("error\n%%EOF\n"));
  await expect(run()).rejects.toThrow("Invoice attachment is unavailable.");
  expect(await read()).toMatchObject({ status: "queued", startedAt: null });
  await run(true);
  expect(await read()).toMatchObject({ status: "failed", startedAt: null, sentAt: null });
  expect(send).not.toHaveBeenCalled();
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

it("retries a refused connection but does not replay a socket failure during handoff", async () => {
  const { run, read, send } = await queued();
  const error = { code: "ESOCKET", command: "CONN" };
  send
    .mockResolvedValueOnce(
      smtpFailure({ ...error, syscall: "connect", originalCode: "ECONNREFUSED" })
    )
    .mockResolvedValueOnce(smtpFailure({ ...error, syscall: "read", originalCode: "ECONNRESET" }));
  await expect(run()).rejects.toThrow("Temporary SMTP rejection.");
  expect(await read()).toMatchObject({ status: "queued", startedAt: null, sentAt: null });
  await run();
  await run();
  expect(await read()).toMatchObject({ status: "unknown", sentAt: null });
  expect(send).toHaveBeenCalledTimes(2);
  expect(smtpFailure({ ...error, originalCode: "ECONNREFUSED" })).toBe("retry");
  expect(smtpFailure({ ...error, syscall: "connect", originalCode: "ETIMEDOUT" })).toBe("retry");
  expect(smtpFailure({ ...error, originalCode: "ECONNRESET" })).toBe("unknown");
});

it("replaces a stale render once and prevents the slow worker from sending or resetting retries", async () => {
  const { delivery, transport, render, send, read } = await queued();
  render.mockImplementationOnce(async () => {
    await Promise.all([recoverInterrupted(db), recoverInterrupted(db)]);
    return pdfBytes();
  });
  await withStaleJob(delivery.id, 2, async (job) => {
    await deliverInvoice(db, delivery.id, transport, job);
    expect(await read()).toMatchObject({ status: "queued", startedAt: null });
    expect(send).not.toHaveBeenCalled();
    expect((await readJob(delivery.id)).id).not.toBe(job.id);
  });
  const replacement = await readJob(delivery.id);
  expect(replacement).toMatchObject({ attempts: 0, max_attempts: 2, locked_by: null });
  await recoverInterrupted(db);
  expect(await readJob(delivery.id)).toEqual(replacement);
  await withStaleJob(delivery.id, 0, async (job) => {
    const replay = () => deliverInvoice(db, delivery.id, transport, job);
    await Promise.all([replay(), replay()]);
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect((await read()).status).toBe("sent");
});

it("cannot acknowledge a newer worker's SMTP attempt when Graphile reuses the job ID", async () => {
  const { delivery, render, transport, send, read } = await queued();
  await withStaleJob(delivery.id, 1, async (current) => {
    const previous = { ...current, attempts: current.attempts - 1, locked_by: "previous" };
    render.mockImplementationOnce(async () => {
      await db
        .update(invoiceDelivery)
        .set({ status: "sending", startedAt: sql`now()` })
        .where(eq(invoiceDelivery.id, delivery.id));
      return pdfBytes();
    });
    // The old renderer wakes up after another attempt has already claimed SMTP.
    await expect(deliverInvoice(db, delivery.id, transport, previous)).rejects.toThrow();
    await expect(deliverInvoice(db, delivery.id, transport, previous)).rejects.toThrow(
      "ownership changed"
    );
    expect((await read()).status).toBe("sending");
    expect(send).not.toHaveBeenCalled();
  });
});

it("releases a crashed final attempt before SMTP without creating another job", async () => {
  const { delivery, transport, read, send } = await queued();
  await db
    .update(invoiceDelivery)
    .set({ createdAt: sql`now() - interval '11 minutes'` })
    .where(eq(invoiceDelivery.id, delivery.id));
  await withStaleJob(delivery.id, 4, async (job) => {
    await recoverInterrupted(db);
    expect(await read()).toMatchObject({ status: "failed", startedAt: null, sentAt: null });
    await deliverInvoice(db, delivery.id, transport, job);
  });
  expect(await readJob(delivery.id)).toBeUndefined();
  expect(send).not.toHaveBeenCalled();
});

it("never replaces a job after claiming SMTP, even with an abandoned Graphile lock", async () => {
  const { delivery, transport, read, send } = await queued();
  const claim = (startedAt: SQL) =>
    db
      .update(invoiceDelivery)
      .set({ status: "sending", startedAt })
      .where(eq(invoiceDelivery.id, delivery.id));
  await withStaleJob(delivery.id, 0, async (job) => {
    await claim(sql`now()`);
    await recoverInterrupted(db);
    expect((await read()).status).toBe("sending");
    expect((await readJob(delivery.id)).id).toBe(job.id);
    await claim(sql`now() - interval '11 minutes'`);
    await recoverInterrupted(db);
    await deliverInvoice(db, delivery.id, transport, job);
    expect((await read()).status).toBe("unknown");
  });
  expect(await readJob(delivery.id)).toBeUndefined();
  expect(send).not.toHaveBeenCalled();
});

it("does not send if the configured sender changed since approval", async () => {
  const { run, read, transport, send } = await queued();
  transport.from = "other@example.test";
  await run();
  expect((await read()).status).toBe("failed");
  expect(send).not.toHaveBeenCalled();
});

it("finishes a failed SMTP initialization on the last job attempt without claiming mail", async () => {
  const { delivery, read, render, run, send } = await queued();
  const transport = {
    get from() {
      return mailTransport({ INVOICE_MAIL_FROM: delivery.fromAddress }).from;
    },
    render,
    send,
  };
  await expect(run(false, transport)).rejects.toThrow("Invoice SMTP transport is unavailable.");
  expect((await read()).status).toBe("queued");
  await run(true, transport);
  expect(await read()).toMatchObject({ status: "failed", startedAt: null, sentAt: null });
  expect(render).not.toHaveBeenCalled();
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
  const capture = { SMTP_HOST: "mailpit", SMTP_PORT: "1025", SMTP_LOCAL_CAPTURE: "true" };
  expect(smtpSettings(capture)).toMatchObject({ ignoreTLS: true, requireTLS: false });
  const railway = { ...capture, SMTP_HOST: "mailpit.railway.internal" };
  expect(smtpSettings(railway)).toMatchObject({ ignoreTLS: true, requireTLS: false });
  expect(smtpSettings({ ...railway, SMTP_LOCAL_CAPTURE: "false" }).requireTLS).toBe(true);
  expect(() => smtpSettings({ ...railway, SMTP_PORT: "587" })).toThrow();
  expect(() =>
    smtpSettings({ ...railway, SMTP_HOST: "mailpit.railway.internal.example.test" })
  ).toThrow();
  expect(() => smtpSettings({ ...capture, SMTP_HOST: "mail.example.test" })).toThrow();
  expect(() => smtpSettings({ ...capture, SMTP_USER: "user", SMTP_PASSWORD: "pass" })).toThrow();
  expect(smtpSettings({ SMTP_HOST: "mailpit", SMTP_PORT: "1025" })).toMatchObject({
    requireTLS: true,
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

it("requires a fresh review when a queued invoice is cancelled before the SMTP handoff", async () => {
  const { credit, run, send, read } = await queued("invoice");
  await credit(120000);
  await run();
  expect(send).not.toHaveBeenCalled();
  expect(await read()).toMatchObject({ status: "cancelled", startedAt: null, sentAt: null });
});

it("rechecks credits after rendering and sends a newly reviewed original with its full PDF", async () => {
  const { actor, id, organizationId, credit, render, run, transport, send, read } = await queued();
  render.mockImplementationOnce(async () => {
    await credit(1);
    return pdfBytes();
  });
  await run();
  expect(send).not.toHaveBeenCalled();
  expect(await read()).toMatchObject({ status: "cancelled", creditVersion: 0 });

  const key = { organizationId, id };
  const { fromAddress, ...form } = await execute(db, actor, prepareInvoiceEmail, key);
  const reviewed = await execute(db, actor, sendInvoiceEmail, {
    ...key,
    ...form,
    recipient: "customer@example.test",
    expectedFromAddress: fromAddress,
    requestId: randomUUID(),
  });
  expect(reviewed.creditVersion).toBe(1);
  await deliverInvoice(db, reviewed.id, transport, await readJob(reviewed.id));
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ creditVersion: 1, message: form.message }),
    expect.objectContaining({
      version: 1,
      totals: { netHalere: 120000, vatHalere: 0, grossHalere: 120000 },
    }),
    pdfBytes()
  );
});

it("rejects a stale manual retry and cancels an already approved retry after a credit", async () => {
  const { actor, id, organizationId, credit, delivery, run, transport, send } = await queued();
  send.mockResolvedValueOnce("failed");
  await run();
  const retry = { id, organizationId, deliveryId: delivery.id, requestId: randomUUID() };
  const next = await execute(db, actor, retryInvoiceEmail, retry);
  await credit(120000);
  await expect(
    execute(db, actor, retryInvoiceEmail, { ...retry, requestId: randomUUID() })
  ).rejects.toMatchObject({ code: "conflict" });
  await deliverInvoice(db, next.id, transport, await readJob(next.id));
  expect(send).toHaveBeenCalledTimes(1);
  expect(await execute(db, actor, retryInvoiceEmail, retry)).toMatchObject({
    id: next.id,
    status: "cancelled",
  });
});

it("rechecks the original after a temporary SMTP rejection", async () => {
  const { run, read, send, credit } = await queued();
  send.mockResolvedValueOnce("retry");
  await expect(run()).rejects.toThrow("Temporary SMTP rejection.");
  await credit(1);
  await run();
  expect(send).toHaveBeenCalledTimes(1);
  expect(await read()).toMatchObject({ status: "cancelled", startedAt: null, sentAt: null });
});

it.each([false, true])(
  "sends a legacy invoice only without credits (credited: %s)",
  async (credited) => {
    const { run, read, delivery, send, credit } = await queued();
    await db
      .update(invoiceDelivery)
      .set({ creditVersion: null })
      .where(eq(invoiceDelivery.id, delivery.id));
    if (credited) await credit(1);
    await run();
    expect(send).toHaveBeenCalledTimes(credited ? 0 : 1);
    expect((await read()).status).toBe(credited ? "cancelled" : "sent");
  }
);
