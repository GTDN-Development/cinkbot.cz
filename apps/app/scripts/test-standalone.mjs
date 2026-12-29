// Run explicitly against a locally built image, outside the development Playwright suite.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { prepareInvoiceProfile } from "../tests/invoice-profile.ts";
import { messagesFor } from "../tests/mailpit.ts";
import { expectTools, invoke } from "../tests/webmcp.ts";

const cwd = new URL("../../../", import.meta.url);
const dir = mkdtempSync(join(tmpdir(), "cinkbot-restore-"));
const original = "cinkbot-test-" + randomUUID();
const restored = original + "-restored";
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (key.startsWith("CINKBOT_") || key.startsWith("COMPOSE_")) delete env[key];
}
env.CINKBOT_ENV = join(dir, "test.env");
env.CINKBOT_PROJECT = original;
env.CINKBOT_PORT = "15180";
env.CINKBOT_MAIL_PORT = "15181";
env.CINKBOT_ORIGIN = "http://127.0.0.1:" + env.CINKBOT_PORT;
const mailbox = "http://127.0.0.1:" + env.CINKBOT_MAIL_PORT;
const run = (...args) =>
  execFileSync("./deploy/cinkbot", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim();

function down(project) {
  execFileSync(
    "docker",
    [
      "compose",
      "--parallel",
      "1",
      "--env-file",
      env.CINKBOT_ENV,
      "-p",
      project,
      "-f",
      "compose.standalone.yaml",
      "down",
      "-v",
    ],
    { cwd, env, stdio: "pipe" }
  );
}

async function issueAndSend(page, fixture) {
  const { path, invoice, recipient, replyTo } = fixture;
  await page.goto(path + "/faktury");
  await expectTools(page, true);
  const { appearance } = await invoke(page, "prepare_invoice");
  expect(appearance.logoId).toHaveLength(64);
  expect(appearance.stampId).toHaveLength(64);
  expect(appearance.stampId).not.toBe(appearance.logoId);
  const id = randomUUID();
  const issued = await invoke(page, "issue_invoice", {
    id,
    invoice: { ...invoice, appearance },
    version: 0,
    requestId: randomUUID(),
  });
  expect(issued.number).toBeTruthy();
  const mail = await invoke(page, "prepare_invoice_email", { id });
  expect(mail.fromAddress).toBe("invoices@example.test");
  const delivery = await invoke(page, "send_invoice_email", {
    id,
    version: issued.version,
    expectedFromAddress: mail.fromAddress,
    recipient,
    replyTo,
    subject: "Test " + issued.number,
    message: "Faktura v příloze.",
    requestId: randomUUID(),
  });
  expect(delivery.status).toBe("queued");
  return issued;
}

let browser;
try {
  run("init");
  run("up");
  const check = run("mail-check");
  for (const service of ["app", "worker"]) {
    assert.ok(check.includes(service + " SMTP verified (Mailpit capture). No mail sent."));
  }
  const inbox = await fetch(mailbox + "/api/v1/messages");
  assert.equal((await inbox.json()).total, 0);
  run("stop", "worker");
  browser = await chromium.launch();
  const page = await browser.newPage({ baseURL: env.CINKBOT_ORIGIN });
  const fixture = await prepareInvoiceProfile(page, mailbox);
  await page.goto(fixture.path + "/nastaveni/banka");
  const notices = page.getByRole("region", { name: "Bankovní avíza" });
  await expect(notices).toContainText("Brzy dostupné");
  await expect(notices.getByRole("button")).toHaveCount(0);
  await page.goto(fixture.path + "/nastaveni/vzhled-faktur");
  await expectTools(page, true);
  await page.locator("input[name=logo]").setInputFiles({
    name: "logo.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="42"/></svg>'
    ),
  });
  await expect(page.getByAltText("Logo na faktuře")).toBeVisible();
  await page.locator("input[name=stamp]").setInputFiles({
    name: "stamp.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="70" height="20"/></svg>'
    ),
  });
  await expect(page.getByAltText("Razítko a podpis na faktuře")).toBeVisible();
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  const first = await issueAndSend(page, fixture);
  const schedule = {
    id: randomUUID(),
    version: 0,
    customerId: fixture.customer.id,
    name: "Pravidelný servis",
    unit: "days",
    every: 14,
    monthEnd: false,
    nextDate: fixture.invoice.dueDate,
    endDate: null,
    items: fixture.invoice.items,
    previousMonthTax: false,
    paymentMethod: "bank",
    bankAccountOverride: null,
    dueDays: 7,
    orderNumber: "",
    note: "",
  };
  expect(await invoke(page, "save_recurring_invoice", schedule)).toMatchObject({
    status: "active",
  });
  // Model an overdue schedule from the original installation while its worker is stopped.
  execFileSync(
    "docker",
    [
      "compose",
      "--env-file",
      env.CINKBOT_ENV,
      "-p",
      original,
      "-f",
      "compose.standalone.yaml",
      "exec",
      "-T",
      "db",
      "psql",
      "-X",
      "-U",
      "cinkbot",
      "-d",
      "cinkbot",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "UPDATE recurring_invoice SET start_date=CURRENT_DATE-1, next_date=CURRENT_DATE-1",
    ],
    { cwd, env, stdio: "pipe" }
  );
  const backup = run("backup", dir);
  run("verify", backup);
  run("stop");
  assert.throws(() => run("restore", backup), /requires a new Compose project/);
  env.CINKBOT_PROJECT = restored;
  env.CINKBOT_AUTH_SECRET = randomUUID();
  assert.throws(() => run("restore", backup), /Restore the original CINKBOT_AUTH_SECRET/);
  delete env.CINKBOT_AUTH_SECRET;
  run("restore", backup);
  run("up");
  const issued = await issueAndSend(page, fixture);
  expect(issued.number).not.toBe(first.number);
  expect(await invoke(page, "read_recurring_invoice", { id: schedule.id })).toMatchObject({
    status: "blocked",
    lastDate: null,
  });
  expect(await invoke(page, "list_invoices", { recurringId: schedule.id })).toMatchObject({
    total: 0,
  });
  expect(await invoke(page, "list_invoice_emails", { id: first.id })).toMatchObject({
    items: [{ status: "unknown" }],
  });
  // Only the new invoice should reach this recipient. The original SMTP outcome is ambiguous.
  const messages = () => messagesFor(page.request, fixture.recipient, mailbox);
  await expect.poll(async () => (await messages()).length, { timeout: 30000 }).toBe(1);
  const [message] = await messages();
  const mail = await (await page.request.get(message.url)).json();
  expect(mail.Subject).toBe("Test " + issued.number);
  expect(mail.Attachments[0].FileName).toContain(issued.number + ".pdf");
  // Simulate an operator-confirmed permanent bounce against the actual outbound Message-ID.
  const history = () => invoke(page, "list_invoice_emails", { id: issued.id });
  await expect.poll(history).toMatchObject({ items: [{ status: "sent" }] });
  const sent = (await history()).items[0];
  const messageId = "<" + sent.id + "@example.test>";
  expect(mail.MessageID.replace(/^<|>$/g, "")).toBe(messageId.slice(1, -1));
  assert.equal(
    execFileSync("./deploy/cinkbot", ["mail-bounce"], {
      cwd,
      env,
      encoding: "utf8",
      input: messageId + "\n",
    }).trim(),
    "Bounce recorded. No mail sent."
  );
  expect(await history()).toMatchObject({ items: [{ status: "bounced", sentAt: sent.sentAt }] });
  await page.reload();
  await expect(page.getByText("E-mail · Nedoručeno")).toBeVisible();
  await page.goto(fixture.path + "/faktury/" + issued.id);
  await expect(page.getByText(/Po odeslání se zpráva vrátila/)).toBeVisible();
  await expectTools(page, true);
  expect(await messages()).toHaveLength(1);
  const from = issued.issueDate;
  const amountHalere = issued.totals.grossHalere;
  const payment = await invoke(page, "record_invoice_payment", {
    id: issued.id,
    version: issued.version,
    paymentVersion: 0,
    requestId: randomUUID(),
    amountHalere,
    paidOn: from,
    method: "bank",
    note: "",
  });
  expect(payment.amountHalere).toBe(amountHalere);
  const { snapshot } = await invoke(page, "export_invoices", { from, to: from, limit: 10 });
  const csv = await page.request.post(fixture.path + "/faktury/export?format=csv", {
    headers: { origin: env.CINKBOT_ORIGIN },
    data: { from, to: from, snapshot },
  });
  expect(csv.status()).toBe(200);
  expect(await csv.text()).toContain(first.number);
  expect(await csv.text()).toContain(issued.number);
  appendFileSync(join(backup, "logos.ndjson"), "corrupted");
  assert.throws(() => run("verify", backup), /checksum or format mismatch/);
  console.log("Standalone install, backup, restore, invoice delivery, payment and CSV passed.");
} finally {
  await browser?.close();
  down(restored);
  down(original);
  rmSync(dir, { recursive: true, force: true });
}
