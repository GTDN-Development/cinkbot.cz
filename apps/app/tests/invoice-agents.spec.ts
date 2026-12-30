import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { unzipSync } from "fflate";
import { z } from "zod";
import { reportPeriod } from "@cinkbot/core/report-period";
import { amount } from "../src/lib/dashboard/format.ts";
import { dashboard as dashboardSchema } from "@cinkbot/core/dashboard";
import { customerRecord } from "@cinkbot/core/directory";
import {
  copyCustomer,
  customerBilling,
  invoiceActivityRows,
  invoiceDetail,
  invoiceExport,
  invoiceList,
  invoicePayment,
  invoiceRecord,
  invoiceSummaryList,
} from "@cinkbot/core/invoice";
import {
  invoiceDelivery,
  invoiceEmailForm,
  invoiceReminderForm,
} from "@cinkbot/core/invoice-email";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { prepareInvoiceProfile, recurringInput } from "./invoice-profile.ts";
import { host, localApp } from "./local-app.ts";
import { invoke, expectTools } from "./webmcp.ts";

async function downloadMcpFile(
  client: Client,
  name: "download_invoice_pdf" | "download_invoice_export",
  input: Record<string, unknown>,
  filename: string,
  mimeType: string
) {
  const result = await client.callTool({ name, arguments: input });
  expect(result.isError, name).toBeFalsy();
  expect(result.content).toHaveLength(1);
  const [block] = result.content;
  if (block?.type !== "resource" || !("blob" in block.resource))
    throw new Error("Missing embedded file");
  const { resource } = block;
  const bytes = Buffer.from(resource.blob, "base64");
  expect(bytes.byteLength).toBeGreaterThan(0);
  expect(resource.mimeType).toBe(mimeType);
  const uri = new URL(resource.uri);
  expect(uri.protocol).toBe("cinkbot-file:");
  expect(uri.pathname.split("/").at(-1)).toBe(filename);
  expect(result.structuredContent).toEqual({ filename, mimeType, sizeBytes: bytes.byteLength });
  return bytes;
}

function expectPdf(bytes: Uint8Array) {
  expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
  expect(Buffer.from(bytes.slice(-1024)).toString("latin1").trimEnd().endsWith("%%EOF")).toBe(true);
}

async function checkConnections(page: Page, name: string, count: number, ...permissions: string[]) {
  const grants = page.getByRole("listitem").filter({ hasText: "Invoice " + name });
  await expect(grants).toHaveCount(count);
  for (const grant of await grants.all()) {
    await grant.getByRole("button", { name: /Upravit oprávnění/ }).click();
    const dialog = page.getByRole("dialog", { name: "Oprávnění aplikace Invoice " + name });
    await expect(dialog).toBeVisible();
    for (const text of permissions) await expect(dialog).toContainText(text);
    await dialog.getByRole("button", { name: "Zavřít" }).click();
    await expect(dialog).toBeHidden();
  }
}

const invoiceClient = { "x-test-client": "127.0.0.9" };
test.use({ extraHTTPHeaders: invoiceClient });

// Keep the standalone API request fixture on the same simulated client as its browser.
async function invoiceConsent(
  page: Page,
  request: APIRequestContext,
  callback: Server,
  headers: typeof invoiceClient
) {
  callback.listen(0, "127.0.0.1");
  await once(callback, "listening");
  const address = callback.address();
  if (!address || typeof address === "string") throw new Error("Missing callback address");
  const redirect_uri = "http://127.0.0.1:" + address.port + "/callback";
  const consent = await page.context().newPage();
  const grants = {
    dashboard: "dashboard:read",
    supplier: "supplier:read supplier:write",
    read: "invoice:read",
    history: "invoice:emails:read",
    payments: "invoice:payments:read",
    record: "invoice:payments:write",
    review: "invoice:locks:write invoice:notes:read invoice:notes:write",
    issue: "invoice:read invoice:write",
    writeOnly: "invoice:write",
    correct: "invoice:read invoice:corrections:write",
    credit: "invoice:read invoice:credits:write",
    send: "invoice:send",
    remind: "invoice:remind",
  };
  const accessScopes = {
    admin:
      "settings:read settings:write preferences:read preferences:write team:read team:write bank:read bank:write security:read security:write",
    ...grants,
    reports:
      "directory:read dashboard:read notifications:read supplier:read invoice:read invoice:payments:read",
    prepare: "directory:read invoice:read invoice:write invoice:recurring:write",
  };
  type Access = keyof typeof accessScopes;
  const common = [...new Set(Object.values(grants).flatMap((grant) => grant.split(" ")))].join(" ");
  function requested(access: Access) {
    if (access === "admin") return accessScopes.admin;
    if (access === "reports") return "directory:read notifications:read " + common;
    return access === "prepare" ? "directory:read " + common + " invoice:recurring:write" : common;
  }
  const clients = new Map<Access, string>();

  async function register(access: Access) {
    const existing = clients.get(access);
    if (existing) return existing;
    const registration = await request.post("/api/auth/oauth2/register", {
      headers,
      data: {
        client_name: "Invoice " + access,
        application_type: "native",
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code"],
        response_types: ["code"],
        scope: requested(access),
      },
    });
    expect(registration.ok()).toBeTruthy();
    const { client_id }: { client_id: string } = await registration.json();
    clients.set(access, client_id);
    return client_id;
  }

  async function connect(resource: string, access: Access) {
    const client_id = await register(access);
    const code_verifier = randomBytes(32).toString("base64url");
    const state = randomUUID();
    const query = new URLSearchParams({
      client_id,
      resource,
      scope: requested(access),
      state,
      redirect_uri,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(code_verifier).digest("base64url"),
    });
    await consent.goto("/api/auth/oauth2/authorize?" + query);
    if (access === "admin") {
      await consent.getByRole("checkbox", { name: "Zápis", exact: true }).click();
      await expect(consent.getByRole("button", { name: "Povolit přístup" })).toBeDisabled();
      await consent.getByRole("checkbox", { name: "Čtení", exact: true }).click();
    } else {
      for (const section of ["Čtení", "Zápis", "Odesílání"])
        await consent.locator("summary").filter({ hasText: section }).click();
      const dashboard = consent.getByRole("switch", { name: "Číst přehled fakturace" });
      const read = consent.getByRole("switch", { name: /Číst faktury/ });
      const history = consent.getByRole("switch", {
        name: "Číst historii e-mailů s fakturami a upomínkami",
      });
      const payments = consent.getByRole("switch", { name: "Číst jednotlivé úhrady faktur" });
      const record = consent.getByRole("switch", { name: "Zapisovat a rušit úhrady faktur" });
      const lock = consent.getByRole("switch", { name: "Zamykat a odemykat vystavené doklady" });
      const notes = consent.getByRole("switch", { name: "Číst interní poznámky u dokladů" });
      const annotate = consent.getByRole("switch", {
        name: "Přidávat a upravovat vlastní interní poznámky",
      });
      const issue = consent.getByRole("switch", { name: /vystavovat faktury/ });
      const correct = consent.getByRole("switch", { name: "Opravovat vystavené faktury" });
      const credit = consent.getByRole("switch", { name: "Vystavovat dobropisy a storno faktury" });
      const email = consent.getByRole("switch", { name: "Odesílat faktury e-mailem" });
      const remind = consent.getByRole("switch", { name: "Odesílat upomínky e-mailem" });
      await expect(dashboard).not.toBeChecked();
      await expect(dashboard).toHaveAccessibleDescription(/součty faktur a úhrad.*jména.*kontaktů/);
      await expect(read).not.toBeChecked();
      await expect(history).not.toBeChecked();
      await expect(history).toHaveAccessibleDescription(/příjemce.*celé texty zpráv/);
      await expect(payments).not.toBeChecked();
      await expect(record).not.toBeChecked();
      await expect(payments).toHaveAccessibleDescription(/poznámek a zrušených záznamů/);
      await expect(record).toHaveAccessibleDescription(/Peníze se tím nepřevádějí/);
      await expect(issue).not.toBeChecked();
      await expect(issue).toHaveAccessibleDescription(/Se čtením faktur.*štítků v celém profilu/);
      await expect(correct).not.toBeChecked();
      await expect(credit).not.toBeChecked();
      await expect(credit).toHaveAccessibleDescription(/Sníží tím zůstatek faktury/);
      await expect(email).not.toBeChecked();
      await expect(email).toHaveAccessibleDescription(/bez dalšího potvrzení.*PDF.*jinou adresu/);
      await expect(remind).not.toBeChecked();
      await expect(remind).toHaveAccessibleDescription(
        /dlužnou částku.*bez dalšího potvrzení.*jinou adresu/
      );
      await expect(correct).toHaveAccessibleDescription(/částku nebo bankovní účet/);
      if (access === "issue" || access === "correct" || access === "credit") await read.click();
      if (access === "review") {
        await expect(lock).not.toBeChecked();
        await expect(notes).not.toBeChecked();
        await expect(annotate).not.toBeChecked();
        await expect(notes).toHaveAccessibleDescription(/včetně autorů a času zápisu/);
        await lock.click();
        await notes.click();
      }
      if (access === "supplier")
        await consent.getByRole("switch", { name: "Číst fakturační profil" }).click();
      if (access === "prepare") {
        await read.click();
        await issue.click();
      }
      const alerts = consent.getByRole("switch", { name: "Číst moje upozornění k fakturám" });
      if (access === "reports") {
        await expect(alerts).not.toBeChecked();
        await dashboard.click();
        await read.click();
        await payments.click();
        await consent.getByRole("switch", { name: "Číst fakturační profil" }).click();
      }
      const choices = {
        reports: alerts,
        prepare: consent.getByRole("switch", { name: "Spravovat pravidelné faktury" }),
        supplier: consent.getByRole("switch", { name: /Měnit údaje dodavatele/ }),
        dashboard,
        read,
        history,
        payments,
        record,
        review: annotate,
        issue,
        writeOnly: issue,
        correct,
        credit,
        send: email,
        remind,
      };
      await choices[access].click();
    }
    await consent.getByRole("button", { name: "Povolit přístup" }).click();
    await consent.waitForURL((url) => url.href.startsWith(redirect_uri + "?"));
    const result = new URL(consent.url()).searchParams;
    expect(result.get("state")).toBe(state);
    const exchange = await request.post("/api/auth/oauth2/token", {
      headers,
      form: {
        client_id,
        grant_type: "authorization_code",
        code: result.get("code")!,
        resource,
        redirect_uri,
        code_verifier,
      },
    });
    expect(exchange.status()).toBe(200);
    const token = await exchange.json();
    expect(token.scope).toBe(accessScopes[access]);
    return token.access_token as string;
  }

  return connect;
}

test("REST, MCP and WebMCP separate invoice creation, corrections, email and read access", async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(60_000);
  const { organizationId, path, id, invoice, customer, bankAccount, recipient, replyTo } =
    await prepareInvoiceProfile(page);
  const draft = { id, version: 0, invoice };
  expect(await invoke(page, "preview_invoice", draft)).toMatchObject({
    blockers: [],
    totals: { grossHalere: 15002 },
  });
  expect(await invoke(page, "list_invoices")).toMatchObject({ total: 0 });
  expect(
    await invoke(page, "save_invoice_draft", { ...draft, requestId: randomUUID() })
  ).toMatchObject({
    id,
    status: "draft",
    number: null,
    version: 1,
  });
  await expect(page.getByRole("link", { name: customer.name })).toHaveAttribute(
    "href",
    path + "/faktury/" + id + "/upravit"
  );
  expect(await invoke(page, "prepare_invoice_email", { id })).toMatchObject({ code: "conflict" });
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({ settlement: null });

  // Give separate integrations distinct invoice permissions through the real consent screen.
  await using callback = createServer((_request, response) => response.end("OK"));
  const connect = await invoiceConsent(page, request, callback, invoiceClient);
  const headers = { authorization: "Bearer " + (await connect(baseURL + "/api/v1", "issue")) };
  const url = "/api/v1/invoices/" + id;
  expect((await request.get("/api/v1/customers", { headers })).status()).toBe(403);
  // Copy and cross-directory search both require explicit directory read access.
  expect((await request.get(url + "/copy", { headers })).status()).toBe(403);
  expect((await request.get("/api/v1/search?search=Oprava", { headers })).status()).toBe(403);
  for (const query of [
    "id=" + id,
    "organizationId=" + organizationId,
    "version=1&version=1",
    "offset=0",
    "unknown=true",
    "version=1e1",
    "version=1.5",
    "version=01",
  ]) {
    expect((await request.get(url + "?" + query, { headers })).status(), query).toBe(400);
  }
  const accounts = await request.get("/api/v1/invoices/bank-accounts", { headers });
  expect(accounts.status()).toBe(200);
  expect(await accounts.json()).toEqual({ bankAccount, additionalBankAccounts: [] });
  const rejected = await request.post(url + "/preview", {
    headers,
    data: { version: 1, invoice: { ...invoice, bankAccountOverride: "87654321/0300" } },
  });
  expect(rejected.status()).toBe(409);
  const pdfHeaders = { ...headers, accept: "application/pdf" };
  const importPreview = await request.post("/api/v1/invoices/" + randomUUID() + "/import/preview", {
    headers: pdfHeaders,
    data: { number: "HIST-01", source: "archive", externalId: "A", invoice },
  });
  expect(importPreview.status()).toBe(200);
  expect(importPreview.headers()["content-type"]).toBe("application/pdf");
  expect(importPreview.headers()["content-disposition"]).toContain("nahled-faktura-HIST-01");
  const preview = await request.post(url + "/preview", {
    headers: pdfHeaders,
    data: { version: 1, invoice },
  });
  expect(preview.headers()["content-type"]).toBe("application/pdf");
  expect(preview.headers()["content-disposition"]).toContain("nahled-konceptu");
  const issue = { version: 1, invoice, requestId: randomUUID() };
  const send = () => request.post(url + "/issue", { headers, data: issue });
  const response = await send();
  expect(response.status()).toBe(201);
  const issued = invoiceRecord.parse(await response.json());
  expect(issued).toMatchObject({
    id,
    version: 2,
    status: "issued",
    appearance: invoice.appearance,
    number: invoice.issueDate.slice(0, 4) + "-001",
  });
  expect(await (await send()).json()).toEqual(issued);
  const pdf = await request.get(url, {
    headers: { ...headers, accept: "application/json;q=0.1, application/pdf;q=1" },
  });
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect(pdf.headers()["content-disposition"]).toContain(issued.number);
  expect(pdf.headers()["server-timing"]).toMatch(/invoice;dur=\d+, pdf;dur=\d+/);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  const preferredJson = await request.get(url, {
    headers: { ...headers, accept: "application/pdf;q=0, application/json" },
  });
  expect(await preferredJson.json()).toMatchObject({ invoice: { id } });
  expect((await request.delete(url, { headers, data: { version: 2 } })).status()).toBe(409);
  expect(
    await invoke(page, "save_invoice_draft", { id, ...issue, requestId: randomUUID() })
  ).toMatchObject({ code: "conflict" });
  const results = await request.get("/api/v1/invoices?status=issued&search=sici", { headers });
  expect(await results.json()).toMatchObject({ total: 1, draftCount: 0, items: [{ id }] });
  const invalid = await request.get("/api/v1/invoices?limit=0", { headers });
  expect(invalid.status()).toBe(400);
  expect(await invalid.json()).toMatchObject({
    error: { code: "invalid_input", issues: [{ field: "limit", code: "too_small" }] },
  });

  const correction = {
    version: issued.version,
    requestId: randomUUID(),
    invoice: {
      ...invoice,
      items: invoice.items.map((item) => ({ ...item, priceHalere: 12000 })),
    },
  };
  const corrections = url + "/corrections";
  const changes = { version: issued.version, invoice: correction.invoice };
  const previewUrl = corrections + "/preview";
  // A grant for creating and issuing invoices must never gain correction rights implicitly.
  expect((await request.post(corrections, { headers, data: correction })).status()).toBe(403);
  expect(
    (await request.post(url + "/preview", { headers: pdfHeaders, data: changes })).status()
  ).toBe(409);
  expect((await request.post(previewUrl, { headers: pdfHeaders, data: changes })).status()).toBe(
    403
  );
  const correctHeaders = {
    authorization: "Bearer " + (await connect(baseURL + "/api/v1", "correct")),
  };
  const jsonPreview = await request.post(previewUrl, { headers: correctHeaders, data: changes });
  expect(jsonPreview.status()).toBe(200);
  const previewResult = await jsonPreview.json();
  expect(previewResult).toMatchObject({
    number: issued.number,
    symbol: issued.variableSymbol,
    totals: { grossHalere: 18000 },
  });
  expect(await invoke(page, "preview_invoice_correction", { id, ...changes })).toEqual(
    previewResult
  );
  const revisedPreview = await request.post(previewUrl, {
    headers: { ...correctHeaders, accept: "application/pdf" },
    data: changes,
  });
  expect(revisedPreview.headers()["content-type"]).toBe("application/pdf");
  expect(revisedPreview.headers()["content-disposition"]).toContain(
    "nahled-faktura-" + issued.number
  );
  expect(await (await request.get(url, { headers })).json()).toMatchObject({ invoice: issued });

  expect(
    (await request.post(url + "/issue", { headers: correctHeaders, data: issue })).status()
  ).toBe(403);
  const correct = () => request.post(corrections, { headers: correctHeaders, data: correction });
  const changed = await correct();
  expect(changed.status()).toBe(201);
  const corrected = invoiceRecord.parse(await changed.json());
  expect(corrected).toMatchObject({
    id,
    number: issued.number,
    status: "issued",
    version: 3,
    totals: { grossHalere: 18000 },
  });
  expect(await (await correct()).json()).toEqual(corrected);
  expect(
    await invoke(page, "correct_invoice", { id, ...correction, requestId: randomUUID() })
  ).toMatchObject({
    code: "conflict",
  });
  const amended = invoiceRecord.parse(
    await invoke(page, "correct_invoice", {
      id,
      version: corrected.version,
      requestId: randomUUID(),
      invoice: { ...correction.invoice, note: "Děkuji." },
    })
  );
  expect(amended).toMatchObject({ id, number: issued.number, version: 4, note: "Děkuji." });
  expect(await (await request.get(url, { headers })).json()).toMatchObject({ invoice: amended });
  const original = url + "?version=" + issued.version;
  expect(await (await request.get(original, { headers })).json()).toMatchObject({
    invoice: issued,
    latestVersion: amended.version,
    settlement: null,
  });
  const originalPdf = await request.get(original, { headers: pdfHeaders });
  expect(originalPdf.headers()["content-type"]).toBe("application/pdf");
  expect(originalPdf.headers()["content-disposition"]).toContain(issued.number + "-v2.pdf");
  expect((await request.get(url + "?version=1", { headers })).status()).toBe(404);
  expect((await request.get(url + "?version=5", { headers: pdfHeaders })).status()).toBe(404);
  for (const query of ["?version=0", "?version=1.5", "?version=2&version=3"]) {
    expect((await request.get(url + query, { headers })).status()).toBe(400);
  }

  const email = url + "/email";
  const emails = url + "/emails";
  const sendHeaders = { authorization: "Bearer " + (await connect(baseURL + "/api/v1", "send")) };
  const defaults = await request.get(email, { headers: sendHeaders });
  expect(defaults.status()).toBe(200);
  const prepared = invoiceEmailForm.parse(await defaults.json());
  expect(prepared).toMatchObject({
    version: amended.version,
    recipient,
    replyTo,
    fromAddress: "invoices@example.test",
  });
  expect(await invoke(page, "prepare_invoice_email", { id })).toEqual(prepared);
  const mail = {
    version: amended.version,
    expectedFromAddress: prepared.fromAddress,
    recipient,
    replyTo,
    subject: "Faktura " + amended.number,
    message: "V příloze posíláme fakturu. Děkujeme.",
    requestId: randomUUID(),
  };
  await test.step("invoice creation and correction grants never authorize email", async () => {
    for (const grant of [headers, correctHeaders]) {
      expect((await request.get(email, { headers: grant })).status()).toBe(403);
      expect((await request.get(emails, { headers: grant })).status()).toBe(403);
      expect((await request.post(emails, { headers: grant, data: mail })).status()).toBe(403);
      const retry = await request.post(emails + "/retry", {
        headers: grant,
        data: { deliveryId: randomUUID(), requestId: randomUUID() },
      });
      expect(retry.status()).toBe(403);
    }
  });
  await test.step("sending is independent of reading and cannot override sender identity", async () => {
    expect((await request.get(url, { headers: sendHeaders })).status()).toBe(403);
    expect((await request.get(emails, { headers: sendHeaders })).status()).toBe(403);
    const submit = (data: object) => request.post(emails, { headers: sendHeaders, data });
    expect((await submit({ ...mail, version: corrected.version })).status()).toBe(409);
    expect((await submit({ ...mail, replyTo: "someone-else@example.test" })).status()).toBe(409);
    expect((await submit({ ...mail, fromAddress: "forged@example.test" })).status()).toBe(400);
    expect(await invoke(page, "list_invoice_emails", { id })).toEqual({ items: [] });
  });
  // The isolated test worker delivers only to the local mail capture service.
  const queue = () => request.post(emails, { headers: sendHeaders, data: mail });
  const queued = await queue();
  expect(queued.status()).toBe(201);
  const delivery = invoiceDelivery.parse(await queued.json());
  expect(delivery).toMatchObject({
    status: "queued",
    actor: expect.stringContaining("REST"),
    invoiceId: id,
    version: amended.version,
    subject: mail.subject,
    recipient,
    replyTo,
    fromAddress: prepared.fromAddress,
  });
  expect(await (await queue()).json()).toMatchObject({ id: delivery.id });
  const retry = { deliveryId: delivery.id, requestId: randomUUID() };
  expect(
    (await request.post(emails + "/retry", { headers: sendHeaders, data: retry })).status()
  ).toBe(409);
  const history = {
    items: [{ id: delivery.id, recipient, message: mail.message, version: amended.version }],
  };
  await test.step("invoice read access does not expose private messages", async () => {
    const reader = { authorization: "Bearer " + (await connect(baseURL + "/api/v1", "read")) };
    const invoice = await request.get(url, { headers: reader });
    expect(invoice.status()).toBe(200);
    expect(await invoice.text()).not.toContain(mail.message);
    expect((await request.get(emails, { headers: reader })).status()).toBe(403);
    expect((await request.get("/api/v1/dashboard", { headers: reader })).status()).toBe(403);
    const messages = {
      authorization: "Bearer " + (await connect(baseURL + "/api/v1", "history")),
    };
    expect(await (await request.get(emails, { headers: messages })).json()).toMatchObject(history);
    expect((await request.get(url, { headers: messages })).status()).toBe(403);
    expect((await request.get(email, { headers: messages })).status()).toBe(403);
  });
  expect(await invoke(page, "list_invoice_emails", { id })).toMatchObject(history);

  const mcp = new URL("/mcp", baseURL);
  const token = await connect(mcp.href, "read");
  const reader = new Client({ name: "reader", version: "0.1.0" });
  try {
    await reader.connect(
      new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
    );
    const { tools } = await reader.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "download_invoice_export",
      "download_invoice_pdf",
      "export_invoices",
      "list_invoice_summaries",
      "list_invoice_tags",
      "list_invoices",
      "list_recurring_invoices",
      "preview_accounting_export",
      "preview_invoice_renumbering",
      "read_customer_billing",
      "read_invoice",
      "read_recurring_invoice",
    ]);
    const dashboard = await reader.callTool({
      name: "read_dashboard",
      arguments: { organizationId },
    });
    expect(dashboard.structuredContent).toMatchObject({ error: { code: "access_denied" } });
    const sent = await reader.callTool({
      name: "list_invoice_emails",
      arguments: { organizationId, id },
    });
    expect(sent.structuredContent).toMatchObject({ error: { code: "access_denied" } });
    const payments = await reader.callTool({
      name: "list_invoice_payments",
      arguments: { organizationId, id },
    });
    expect(payments.structuredContent).toMatchObject({ error: { code: "access_denied" } });
    const forbiddenEmail = await reader.callTool({
      name: "send_invoice_email",
      arguments: { organizationId, id, ...mail, requestId: randomUUID() },
    });
    expect(forbiddenEmail.structuredContent).toMatchObject({ error: { code: "access_denied" } });
    const read = await reader.callTool({ name: "read_invoice", arguments: { organizationId, id } });
    expect(read.structuredContent).toMatchObject({
      invoice: amended,
      events: [
        {
          type: "corrected",
          version: 4,
          actor: expect.stringContaining("WebMCP"),
          changes: [{ field: "note", before: "", after: "Děkuji." }],
        },
        {
          type: "corrected",
          version: 3,
          actor: expect.stringContaining("REST"),
          changes: expect.arrayContaining([
            expect.objectContaining({
              field: "totals.grossHalere",
              before: "15002",
              after: "18000",
            }),
          ]),
        },
        { type: "issued", actor: expect.stringContaining("REST") },
        { type: "created", actor: expect.stringContaining("WebMCP") },
      ],
    });
    expect(JSON.stringify(read.structuredContent)).not.toContain(customer.note);
    const historical = await reader.callTool({
      name: "read_invoice",
      arguments: { organizationId, id, version: corrected.version },
    });
    expect(historical.structuredContent).toMatchObject({ invoice: corrected, latestVersion: 4 });
    expectPdf(
      await downloadMcpFile(
        reader,
        "download_invoice_pdf",
        { id, version: issued.version },
        "faktura-" + issued.number + "-v2.pdf",
        "application/pdf"
      )
    );
    for (const [input, code] of [
      [{ id, version: 5 }, "not_found"],
      [{ id, organizationId: randomUUID() }, "access_denied"],
    ] as const) {
      expect(
        await reader.callTool({ name: "download_invoice_pdf", arguments: input })
      ).toMatchObject({
        isError: true,
        structuredContent: { error: { code } },
        content: [{ type: "text" }],
      });
    }
    const denied = await reader.callTool({
      name: "correct_invoice",
      arguments: { ...correction, organizationId, id, requestId: randomUUID(), version: 4 },
    });
    expect(denied.isError).toBeTruthy();
    expect(denied.structuredContent).toMatchObject({ error: { code: "access_denied" } });
    expect(
      (
        await reader.callTool({
          name: "delete_invoice_draft",
          arguments: { organizationId, id, version: 2 },
        })
      ).isError
    ).toBeTruthy();
  } finally {
    await reader.close();
  }

  const sendToken = await connect(mcp.href, "send");
  const sender = new Client({ name: "sender", version: "0.1.0" });
  try {
    await sender.connect(
      new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => sendToken } })
    );
    const { tools } = await sender.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "prepare_invoice_email",
      "retry_invoice_email",
      "send_invoice_email",
    ]);
    for (const tool of tools) {
      const prepare = tool.name === "prepare_invoice_email";
      expect(tool.annotations).toMatchObject({ readOnlyHint: prepare, openWorldHint: !prepare });
    }
    const draftEmail = await sender.callTool({
      name: "prepare_invoice_email",
      arguments: { organizationId, id },
    });
    expect(draftEmail.structuredContent).toEqual(prepared);
    const stale = await sender.callTool({
      name: "send_invoice_email",
      arguments: {
        organizationId,
        id,
        ...mail,
        version: corrected.version,
        requestId: randomUUID(),
      },
    });
    expect(stale.structuredContent).toMatchObject({ error: { code: "conflict" } });
  } finally {
    await sender.close();
  }
  await page.goto(path + "/nastaveni/propojene-aplikace");
  await checkConnections(page, "send", 2, "Odesílat faktury e-mailem");
  await checkConnections(page, "history", 1, "Číst historii e-mailů s fakturami a upomínkami");
  await checkConnections(page, "issue", 1, "Pro kontrolu importu chybí čtení úhrad, přehledu.");
});

test.describe("invoice readiness", () => {
  const headers = { "x-test-client": "127.0.0.197" };
  test.use({ extraHTTPHeaders: headers });
  test("incomplete previews explain how to fix issuance across all transports", async ({
    page,
    request,
    baseURL,
  }) => {
    const { id, invoice } = await prepareInvoiceProfile(page);
    const note = "Private " + randomUUID();
    const draft = { version: 0, invoice: { ...invoice, customer: null, items: [], note } };
    const issue = { ...draft, requestId: randomUUID() };
    const blockers = [
      { field: "invoice.customer", code: "required" },
      { field: "invoice.items", code: "required" },
    ];
    const error = { code: "invalid_input", issues: blockers };
    const preview = await invoke(page, "preview_invoice", { id, ...draft });
    expect(preview).toMatchObject({ blockers });
    expect(await invoke(page, "issue_invoice", { id, ...issue })).toMatchObject({
      code: error.code,
    });
    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, headers);
    const api = baseURL + "/api/v1";
    const auth = { authorization: "Bearer " + (await connect(api, "issue")) };
    const url = api + "/invoices/" + id;
    const response = await request.post(url + "/preview", { headers: auth, data: draft });
    expect(await response.json()).toEqual(preview);
    const failed = await request.post(url + "/issue", { headers: auth, data: issue });
    expect(failed.status()).toBe(400);
    const problem = await failed.json();
    expect(problem).toMatchObject({ error });
    expect(JSON.stringify(problem)).not.toContain(note);
    const mcp = new URL("/mcp", baseURL);
    const token = await connect(mcp.href, "issue");
    const client = new Client({ name: "invoice-check", version: "1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
      );
      const result = await client.callTool({
        name: "preview_invoice",
        arguments: { id, ...draft },
      });
      expect(result.structuredContent).toEqual(preview);
      const rejected = await client.callTool({
        name: "issue_invoice",
        arguments: { id, ...issue },
      });
      expect(rejected).toMatchObject({
        isError: true,
        content: [{ type: "text", text: expect.stringContaining("[invalid_input]") }],
        structuredContent: { error },
      });
      expect(JSON.stringify(rejected)).not.toContain(note);
      expect(await invoke(page, "list_invoices")).toMatchObject({ total: 0 });
    } finally {
      await client.close();
    }
  });
});

test.describe("MCP invoice issuance", () => {
  const headers = { "x-test-client": "127.0.0.195" };
  test.use({ extraHTTPHeaders: headers });
  test("recovers a lost issue response and issues only once on concurrent retries", async ({
    page,
    request,
    baseURL,
  }) => {
    const { id, invoice } = await prepareInvoiceProfile(page);
    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, headers);
    const url = new URL("/mcp", baseURL);
    const token = await connect(url.href, "issue");
    const client = new Client({ name: "issuer", version: "0.1.0" });
    let loseFirstIssue = true;
    try {
      await client.connect(
        new StreamableHTTPClientTransport(url, {
          authProvider: { token: async () => token },
          fetch: async (url, init) => {
            const response = await fetch(url, init);
            const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
            if (loseFirstIssue && body?.params?.name === "issue_invoice") {
              loseFirstIssue = false;
              // Let the server finish the write, then discard the reply before the SDK sees it.
              await response.arrayBuffer();
              throw new Error("Lost issue response");
            }
            return response;
          },
        })
      );
      const { tools } = await client.listTools();
      expect(tools.find((tool) => tool.name === "issue_invoice")?.inputSchema.required).toEqual(
        expect.arrayContaining(["id", "requestId", "invoice", "version"])
      );
      const first = { id, invoice, version: 0, requestId: randomUUID() };
      const issue = (args: typeof first) =>
        client.callTool({ name: "issue_invoice", arguments: args });
      await expect(issue(first)).rejects.toThrow("Lost issue response");
      const read = () => client.callTool({ name: "read_invoice", arguments: { id } });
      const saved = invoiceDetail.parse((await read()).structuredContent);
      const year = invoice.issueDate.slice(0, 4);
      expect(saved).toMatchObject({
        invoice: { id, version: 1, status: "issued", number: year + "-001" },
        events: [{ type: "issued", actor: expect.stringContaining("MCP") }],
      });
      expect((await issue(first)).structuredContent).toEqual(saved.invoice);
      for (const change of [
        { id: randomUUID() },
        { requestId: randomUUID() },
        { invoice: { ...invoice, note: "Změna" } },
      ]) {
        expect(await issue({ ...first, ...change })).toMatchObject({
          isError: true,
          structuredContent: { error: { code: "conflict" } },
        });
      }
      expect((await read()).structuredContent).toEqual(saved);
      expect((await client.callTool({ name: "list_invoices" })).structuredContent).toMatchObject({
        total: 1,
        items: [{ id }],
      });

      // A deliberately separate issue with fresh IDs must still get the next number.
      const second = { ...first, id: randomUUID(), requestId: randomUUID() };
      const [issued, concurrent] = await Promise.all([issue(second), issue(second)]);
      expect(issued.structuredContent).toMatchObject({ id: second.id, number: year + "-002" });
      expect(concurrent.structuredContent).toEqual(issued.structuredContent);
    } finally {
      await client.close();
    }
  });
});

test.describe("profile tags", () => {
  const client = { "x-test-client": "127.0.0.178" };
  test.use({ extraHTTPHeaders: client });
  test("REST and WebMCP manage reusable tags only with invoice read and write access", async ({
    page,
    request,
    baseURL,
  }) => {
    const { id, invoice } = await prepareInvoiceProfile(page);
    await invoke(page, "save_invoice_draft", { id, version: 0, invoice, requestId: randomUUID() });
    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, client);
    const api = baseURL + "/api/v1";
    const url = api + "/invoice-tags";
    const previous = { name: "Historie", color: "#cc1122" };
    const tag = { name: "Archiv", color: "#2288cc" };
    const data = { tag: previous };
    for (const grant of ["read", "writeOnly"] as const) {
      const headers = { authorization: "Bearer " + (await connect(api, grant)) };
      for (const endpoint of [url, url + "/delete"]) {
        expect((await request.post(endpoint, { headers, data })).status()).toBe(403);
      }
    }
    const headers = { authorization: "Bearer " + (await connect(api, "issue")) };
    const created = await request.post(url, { headers, data });
    expect(created.status()).toBe(201);
    expect(await created.json()).toEqual(previous);
    expect(await invoke(page, "list_invoice_tags")).toEqual({
      tags: [previous],
      unused: [previous.name],
    });
    expect(await invoke(page, "update_invoice_tags", { ids: [id], add: [previous] })).toEqual({
      updated: 1,
    });
    expect(await invoke(page, "save_invoice_tag", { previous, tag })).toEqual(tag);
    const stale = await request.post(url, { headers, data: { previous, tag } });
    expect(stale.status()).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: "conflict" } });
    const assigned = await request.get(api + "/invoices/" + id, { headers });
    expect(await assigned.json()).toMatchObject({ invoice: { version: 1 }, tags: [tag] });
    const remove = () => request.post(url + "/delete", { headers, data: { tag } });
    expect((await remove()).status()).toBe(409);
    const detached = await request.patch(url, { headers, data: { ids: [id], remove: [tag.name] } });
    expect(await detached.json()).toEqual({ updated: 1 });
    expect(await (await request.get(url, { headers })).json()).toEqual({
      tags: [tag],
      unused: [tag.name],
    });
    expect(await (await remove()).json()).toEqual({ deleted: true });
    expect(await invoke(page, "list_invoice_tags")).toEqual({ tags: [], unused: [] });
  });
});

test.describe("customer billing", () => {
  const billingClient = { "x-test-client": "127.0.0.59" };
  test.use({ extraHTTPHeaders: billingClient });

  test("invoice readers get the same customer totals and filtered invoices across transports", async ({
    page,
    request,
    baseURL,
  }) => {
    const { organizationId, invoice, customer } = await prepareInvoiceProfile(page);
    const other = customerRecord.parse(
      await invoke(page, "create_customer", { name: customer.name })
    );
    const issue = async (contact: typeof customer) =>
      invoiceRecord.parse(
        await invoke(page, "issue_invoice", {
          id: randomUUID(),
          version: 0,
          requestId: randomUUID(),
          invoice: { ...invoice, customer: copyCustomer(organizationId, contact) },
        })
      );
    const issued = await issue(customer);
    await issue(other);
    const note = "Poznámka k převodu";
    await invoke(page, "record_invoice_payment", {
      id: issued.id,
      version: issued.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: 5002,
      paidOn: issued.issueDate,
      method: "bank",
      note,
    });

    const customerId = customer.id;
    const year = Number(issued.issueDate.slice(0, 4));
    const summary = customerBilling.parse(
      await invoke(page, "read_customer_billing", { customerId, year })
    );
    expect(summary).toMatchObject({
      year,
      issued: { count: 1, grossHalere: "15002" },
      outstanding: { count: 1, amountHalere: "10000" },
      paymentTiming: { count: 0, averageDays: null },
    });
    const filter = { customerId, status: "unpaid" };
    const invoices = invoiceList.parse(await invoke(page, "list_invoices", filter));
    const summaries = await invoke(page, "list_invoice_summaries", filter);
    const { items, ...counts } = invoiceSummaryList.parse(summaries);
    expect(summaries).toEqual({ items, ...counts });
    expect(invoices).toMatchObject(counts);
    expect(items).toMatchObject([
      {
        id: issued.id,
        customer: { sourceId: customer.id, fields: { name: customer.name } },
        itemCount: 1,
        firstItemName: "Oprava",
        totals: { grossHalere: 15002 },
        settlement: { outstandingHalere: 10000 },
      },
    ]);
    expect(JSON.stringify(summaries)).not.toContain(customer.email);
    expect(invoices).toMatchObject({
      total: 1,
      unpaidCount: 1,
      items: [{ id: issued.id }],
    });
    for (const hidden of [customer.note, note]) {
      expect(JSON.stringify({ invoices, summary })).not.toContain(hidden);
    }

    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, billingClient);
    const api = baseURL + "/api/v1";
    const headers = { authorization: "Bearer " + (await connect(api, "read")) };
    const endpoint = api + "/invoices/customer-billing?customerId=" + customerId;
    const current = await request.get(endpoint, { headers });
    expect(await current.json()).toEqual(summary);
    const previous = await request.get(endpoint, { headers, params: { year: year - 1 } });
    expect(await previous.json()).toMatchObject({
      year: year - 1,
      issued: { count: 0, grossHalere: "0" },
      outstanding: summary.outstanding,
    });
    const pageOfInvoices = await request.get(api + "/invoices", { headers, params: filter });
    expect(await pageOfInvoices.json()).toEqual(invoices);
    const brief = api + "/invoices/summaries";
    const pageOfSummaries = await request.get(brief, { headers, params: filter });
    expect(await pageOfSummaries.json()).toEqual(summaries);
    for (const invalid of ["?customerId=invalid", "?sort=amount", "?limit=0"]) {
      expect((await request.get(brief + invalid, { headers })).status()).toBe(400);
    }
    for (const invalid of ["&year=02025", "&year=2025.5", "&year=0", "&customerId=" + other.id]) {
      expect((await request.get(endpoint + invalid, { headers })).status()).toBe(400);
    }
    expect((await request.get(api + "/invoices?customerId=invalid", { headers })).status()).toBe(
      400
    );

    const mcp = new URL("/mcp", baseURL);
    const token = await connect(mcp.href, "read");
    const reader = new Client({ name: "billing", version: "0.1.0" });
    try {
      await reader.connect(
        new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
      );
      const billing = await reader.callTool({
        name: "read_customer_billing",
        arguments: { organizationId, customerId, year },
      });
      expect(billing.structuredContent).toEqual(summary);
      const rows = await reader.callTool({
        name: "list_invoices",
        arguments: { organizationId, ...filter },
      });
      expect(rows.structuredContent).toEqual(invoices);
      const results = await reader.callTool({ name: "list_invoice_summaries", arguments: filter });
      expect(results.structuredContent).toEqual(summaries);
    } finally {
      await reader.close();
    }
  });
});

test.describe("accounting exports", () => {
  const exportClient = { "x-test-client": "127.0.0.58" };
  test.use({ extraHTTPHeaders: exportClient });

  test("invoice readers export the same issued revisions across transports and detect stale downloads", async ({
    page,
    request,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const { organizationId, path, id, invoice, customer } = await prepareInvoiceProfile(page);
    const issued = invoiceRecord.parse(
      await invoke(page, "issue_invoice", { id, version: 0, invoice, requestId: randomUUID() })
    );
    const draftId = randomUUID();
    expect(
      await invoke(page, "save_invoice_draft", {
        id: draftId,
        version: 0,
        invoice,
        requestId: randomUUID(),
      })
    ).toMatchObject({ status: "draft" });
    const selection = {
      from: issued.issueDate,
      to: issued.issueDate,
      dateBy: "tax",
      search: "sici",
      status: "unpaid",
    };
    const original = invoiceExport.parse(await invoke(page, "export_invoices", selection));
    const note = "Podrobnosti platby jen pro účetní";
    expect(
      await invoke(page, "record_invoice_payment", {
        id,
        version: issued.version,
        paymentVersion: 0,
        requestId: randomUUID(),
        amountHalere: 5002,
        paidOn: issued.issueDate,
        method: "bank",
        note,
      })
    ).toMatchObject({ amountHalere: 5002 });
    const current = invoiceExport.parse(await invoke(page, "export_invoices", selection));
    expect(current).toMatchObject({
      total: 1,
      grossHalere: "15002",
      items: [{ ...issued, settlement: { status: "partial", outstandingHalere: 10000 } }],
    });
    expect(current.snapshot).not.toBe(original.snapshot);
    for (const hidden of [draftId, customer.note, note])
      expect(JSON.stringify(current)).not.toContain(hidden);

    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, exportClient);
    const api = baseURL + "/api/v1";
    const endpoint = api + "/invoices/export";
    const download = endpoint + "?format=csv";
    const headers = { authorization: "Bearer " + (await connect(api, "read")) };
    const writer = { authorization: "Bearer " + (await connect(api, "writeOnly")) };
    const data = { ...selection, snapshot: current.snapshot };
    const preview = await invoke(page, "preview_accounting_export", data);
    expect(preview).toMatchObject({ total: 1, grossHalere: current.grossHalere, comparison: null });
    expect(preview).not.toHaveProperty("items");
    expect(await (await request.post(endpoint + "/preview", { headers, data })).json()).toEqual(
      preview
    );
    for (const url of [endpoint, download, endpoint + "/preview"]) {
      expect((await request.post(url, { headers: writer, data })).status()).toBe(403);
      const stale = await request.post(url, {
        headers,
        data: { ...selection, snapshot: original.snapshot },
      });
      expect(stale.status()).toBe(409);
      expect(await stale.json()).toMatchObject({ error: { code: "conflict" } });
    }
    const response = await request.post(endpoint, { headers, data: { ...data, limit: 1 } });
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual(current);
    for (const filter of [{ status: "paid" }, { search: "No match" }]) {
      const empty = await request.post(endpoint, { headers, data: { ...selection, ...filter } });
      expect(await empty.json()).toMatchObject({ total: 0, items: [] });
    }
    for (const paging of [{ limit: 1 }, { offset: 0 }]) {
      expect(
        (await request.post(download, { headers, data: { ...data, ...paging } })).status()
      ).toBe(400);
    }
    const file = await request.post(download, { headers, data });
    expect(file.status()).toBe(200);
    expect(file.headers()["content-type"]).toMatch(/^text\/csv/);
    expect(file.headers()["content-disposition"]).toContain(".csv");
    expect(file.headers()["cache-control"]).toContain("no-store");
    const csv = await file.text();
    expect(csv.trim().split("\r\n")).toHaveLength(2);
    expect(csv).toContain(issued.number!);
    expect(csv).toContain(customer.name);
    expect(csv).toContain('"150.02"');
    expect(csv).toContain('"100.00"');
    for (const hidden of [draftId, customer.note, note]) expect(csv).not.toContain(hidden);

    const mcp = new URL("/mcp", baseURL);
    const token = await connect(mcp.href, "read");
    const reader = new Client({ name: "exports", version: "0.1.0" });
    try {
      await reader.connect(
        new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
      );
      const { tools } = await reader.listTools();
      expect(tools.find((tool) => tool.name === "export_invoices")?.annotations).toMatchObject({
        readOnlyHint: true,
        openWorldHint: false,
      });
      const exported = await reader.callTool({
        name: "export_invoices",
        arguments: { organizationId, ...data },
      });
      expect(exported.structuredContent).toEqual(current);

      for (const name of ["download_invoice_export", "download_invoice_pdf"]) {
        const tool = tools.find((tool) => tool.name === name)!;
        expect(tool.annotations).toMatchObject({
          readOnlyHint: true,
          idempotentHint: true,
          destructiveHint: false,
          openWorldHint: false,
        });
        expect(tool.inputSchema.properties?.organizationId).toMatchObject({
          const: organizationId,
        });
        expect(tool.inputSchema.required).not.toContain("organizationId");
        if (name === "download_invoice_export") {
          expect(tool.inputSchema.required?.sort()).toEqual(["format", "from", "snapshot", "to"]);
          expect(tool.inputSchema.properties).not.toHaveProperty("offset");
          expect(tool.inputSchema.properties).not.toHaveProperty("limit");
        }
      }
      for (const [input, code] of [
        [{ ...selection, format: "csv" }, "invalid_input"],
        [{ ...data, format: "csv", limit: 1 }, "invalid_input"],
        [{ ...data, format: "csv", offset: 0 }, "invalid_input"],
        [{ ...data, format: "csv", snapshot: original.snapshot }, "conflict"],
        [{ ...data, format: "csv", organizationId: randomUUID() }, "access_denied"],
      ] as const) {
        expect(
          await reader.callTool({ name: "download_invoice_export", arguments: input })
        ).toMatchObject({
          isError: true,
          structuredContent: { error: { code } },
          content: [{ type: "text" }],
        });
      }
      const getPdf = (id: string, filename: string) =>
        downloadMcpFile(reader, "download_invoice_pdf", { id }, filename, "application/pdf");
      expectPdf(await getPdf(id, "faktura-" + issued.number + ".pdf"));
      expectPdf(await getPdf(draftId, "nahled-konceptu.pdf"));
      const getFile = (format: string, label = format, fields: object = data) => {
        const table = format === "csv" || format === "excel";
        const filename = "cinkbot-" + label + "-" + issued.issueDate + "_" + issued.issueDate;
        return downloadMcpFile(
          reader,
          "download_invoice_export",
          { ...fields, format },
          filename + (table ? ".csv" : ".zip"),
          table ? "text/csv" : "application/zip"
        );
      };
      expect((await getFile("csv", "prehled")).equals(await file.body())).toBe(true);
      const excel = await getFile("excel");
      expect(excel.toString()).toContain('\uFEFF"Číslo faktury";');
      expect(excel.toString()).toContain('"50,02";"100,00"');
      const filename = "001-faktura-" + issued.number + "-v1";
      const pdf = unzipSync(await getFile("pdf"));
      expect(Object.keys(pdf)).toEqual([filename + ".pdf"]);
      expectPdf(pdf[filename + ".pdf"]!);
      const isdoc = unzipSync(await getFile("isdoc"));
      expect(Object.keys(isdoc)).toEqual([filename + ".isdoc"]);
      const xml = Buffer.from(isdoc[filename + ".isdoc"]!);
      expect(xml.toString()).toContain("<ID>" + issued.number + "</ID>");
      expect(xml.toString()).not.toContain(note);
      const bundle = unzipSync(await getFile("bundle", "podklady"));
      expect(Object.keys(bundle).sort()).toEqual([
        "ISDOC/" + filename + ".isdoc",
        "PDF/" + filename + ".pdf",
        "prehled.csv",
      ]);
      expectPdf(bundle["PDF/" + filename + ".pdf"]!);
      expect(xml.equals(bundle["ISDOC/" + filename + ".isdoc"]!)).toBe(true);
      expect(excel.equals(bundle["prehled.csv"]!)).toBe(true);

      // Full REST and MCP downloads must neither create nor advance the team's comparison.
      const period = { from: issued.issueDate, to: issued.issueDate };
      const compare = () => invoke(page, "preview_accounting_export", period);
      expect((await request.post(download, { headers, data: period })).status()).toBe(200);
      const { snapshot } = invoiceExport.parse(await invoke(page, "export_invoices", period));
      await getFile("csv", "prehled", { ...period, snapshot });
      expect(await compare()).toMatchObject({ comparison: null });
      const handoff = await page.request.post(path + "/faktury/export?format=csv", {
        headers: { origin: new URL(page.url()).origin },
        data: { ...period, snapshot },
      });
      expect(handoff.status()).toBe(200);
      const added = invoiceRecord.parse(
        await invoke(page, "issue_invoice", {
          id: randomUUID(),
          version: 0,
          invoice,
          requestId: randomUUID(),
        })
      );
      const pending = await compare();
      expect(pending).toMatchObject({
        comparison: { total: 1, changes: [{ id: added.id, kind: "added" }] },
      });
      const full = await request.post(endpoint, { headers, data: period });
      const rows = await reader.callTool({ name: "export_invoices", arguments: period });
      expect(rows.structuredContent).toEqual(invoiceExport.parse(await full.json()));
      expect((await request.post(download, { headers, data: period })).status()).toBe(200);
      await getFile("csv", "prehled", {
        ...period,
        snapshot: invoiceExport.parse(rows.structuredContent).snapshot,
      });
      expect(await compare()).toEqual(pending);
    } finally {
      await reader.close();
    }
  });
});

test("MCP rejects incomplete, oversized and superseded PDFs without returning any bytes", async ({
  browser,
  playwright,
}) => {
  test.setTimeout(60_000);
  const rendering = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let mode = "incomplete";
  await using renderer = createServer(async (request, response) => {
    request.resume();
    response.setHeader("Content-Type", "application/pdf");
    if (mode === "incomplete") return response.end("%PDF-1.7");
    if (mode === "oversized") {
      response.write("%PDF-1.7\n");
      response.write(Buffer.alloc(4 * 1024 * 1024));
      return response.end("\n%%EOF");
    }
    rendering.resolve();
    await release.promise;
    response.end("%PDF-1.7\n%%EOF");
  });
  renderer.listen(0, host);
  await once(renderer, "listening");
  const address = renderer.address();
  if (!address || typeof address === "string") throw new Error("Missing renderer address");
  await using app = await localApp({
    env: { GOTENBERG_URL: "http://" + host + ":" + address.port },
  });
  const headers = { "x-test-client": "127.0.5.239" };
  const options = { baseURL: app.origin, extraHTTPHeaders: headers };
  await using context = await browser.newContext(options);
  await using request = await playwright.request.newContext(options);
  const page = await context.newPage();
  const { id, invoice } = await prepareInvoiceProfile(page);
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", { id, invoice, requestId: randomUUID(), version: 0 })
  );
  await using callback = createServer((_request, response) => response.end("OK"));
  const connect = await invoiceConsent(page, request, callback, headers);
  const endpoint = new URL("/mcp", app.origin);
  const token = await connect(endpoint.href, "read");
  const client = new Client({ name: "PDF checks", version: "0.1.0" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, { authProvider: { token: async () => token } })
    );
    const pdf = () => client.callTool({ name: "download_invoice_pdf", arguments: { id } });
    const failure = (code: string) => ({
      isError: true,
      structuredContent: { error: { code } },
      content: [{ type: "text" }],
    });
    expect(await pdf()).toMatchObject(failure("unavailable"));
    mode = "oversized";
    expect(await pdf()).toMatchObject(failure("too_large"));
    const period = { from: issued.issueDate, to: issued.issueDate };
    const { snapshot } = invoiceExport.parse(await invoke(page, "export_invoices", period));
    expect(
      await client.callTool({
        name: "download_invoice_export",
        arguments: { ...period, snapshot, format: "pdf" },
      })
    ).toMatchObject(failure("too_large"));

    mode = "hold";
    const pending = pdf();
    await Promise.race([
      rendering.promise,
      pending.then(() => {
        throw new Error("PDF returned before rendering");
      }),
    ]);
    expect(
      await invoke(page, "correct_invoice", {
        id,
        version: issued.version,
        requestId: randomUUID(),
        invoice: { ...invoice, note: "Změna při generování" },
      })
    ).toMatchObject({ version: issued.version + 1 });
    release.resolve();
    expect(await pending).toMatchObject(failure("conflict"));
  } finally {
    release.resolve();
    await client.close();
  }
});

test.describe("overdue payment reminders", () => {
  const reminderClient = { "x-test-client": "127.0.0.49" };
  test.use({ extraHTTPHeaders: reminderClient });

  test("a reminder grant is separate from invoice email and rechecks the balance across transports", async ({
    page,
    request,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const { organizationId, path, id, invoice, customer, bankAccount, recipient, replyTo } =
      await prepareInvoiceProfile(page);
    const date = new Date(invoice.issueDate);
    date.setUTCDate(date.getUTCDate() - 1);
    const yesterday = date.toISOString().slice(0, 10);
    const issued = invoiceRecord.parse(
      await invoke(page, "issue_invoice", {
        id,
        invoice: { ...invoice, issueDate: yesterday, dueDate: yesterday },
        version: 0,
        requestId: randomUUID(),
      })
    );
    const initial = invoiceReminderForm.parse(
      await invoke(page, "prepare_invoice_reminder", { id })
    );
    expect(initial).toMatchObject({
      recipient,
      replyTo,
      version: issued.version,
      paymentVersion: 0,
      outstandingHalere: 15002,
      lastReminderId: null,
      reminderCount: 0,
    });
    const command = (form: typeof initial) => ({
      recipient: form.recipient,
      replyTo: form.replyTo,
      expectedFromAddress: form.fromAddress,
      subject: form.subject,
      message: form.message,
      version: form.version,
      paymentVersion: form.paymentVersion,
      outstandingHalere: form.outstandingHalere,
      lastReminderId: form.lastReminderId,
      requestId: randomUUID(),
    });
    const note = "Interní poznámka k úhradě";
    expect(
      await invoke(page, "record_invoice_payment", {
        id,
        version: issued.version,
        paymentVersion: 0,
        requestId: randomUUID(),
        amountHalere: 5002,
        paidOn: invoice.issueDate,
        method: "bank",
        note,
      })
    ).toMatchObject({ amountHalere: 5002 });

    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, reminderClient);
    const api = baseURL + "/api/v1";
    const url = api + "/invoices/" + id;
    const email = { authorization: "Bearer " + (await connect(api, "send")) };
    const headers = { authorization: "Bearer " + (await connect(api, "remind")) };
    expect((await request.get(url + "/reminder", { headers: email })).status()).toBe(403);
    expect(
      (await request.post(url + "/reminders", { headers: email, data: command(initial) })).status()
    ).toBe(403);
    for (const resource of ["", "/email", "/emails", "/payments"]) {
      expect((await request.get(url + resource, { headers })).status()).toBe(403);
    }

    const response = await request.get(url + "/reminder", { headers });
    expect(response.status()).toBe(200);
    const prepared = invoiceReminderForm.parse(await response.json());
    expect(prepared).toEqual(await invoke(page, "prepare_invoice_reminder", { id }));
    expect(prepared).toMatchObject({ paymentVersion: 1, outstandingHalere: 10000 });
    expect(prepared.message).toMatch(/100\sKč/);
    expect(prepared.message).toContain(bankAccount);
    expect(prepared.message).toContain("s variabilním symbolem " + issued.variableSymbol);
    expect(JSON.stringify(prepared)).not.toContain(note);
    expect(JSON.stringify(prepared)).not.toContain(customer.note);
    const mcp = new URL("/mcp", baseURL);
    const token = await connect(mcp.href, "remind");
    const client = new Client({ name: "reminders", version: "0.1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
      );
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "prepare_invoice_reminder",
        "send_invoice_reminder",
      ]);
      for (const tool of tools) {
        const prepare = tool.name === "prepare_invoice_reminder";
        expect(tool.annotations).toMatchObject({ readOnlyHint: prepare, openWorldHint: !prepare });
      }
      const form = await client.callTool({
        name: "prepare_invoice_reminder",
        arguments: { organizationId, id },
      });
      expect(form.structuredContent).toEqual(prepared);
      const stale = await client.callTool({
        name: "send_invoice_reminder",
        arguments: { organizationId, id, ...command(initial) },
      });
      expect(stale.structuredContent).toMatchObject({ error: { code: "conflict" } });
    } finally {
      await client.close();
    }
    expect(await invoke(page, "list_invoice_emails", { id })).toEqual({ items: [] });
    // The test worker sends only to the local mail capture service.
    const data = command(prepared);
    const enqueue = () => request.post(url + "/reminders", { headers, data });
    const queued = await enqueue();
    expect(queued.status()).toBe(201);
    const delivery = invoiceDelivery.parse(await queued.json());
    expect(delivery).toMatchObject({
      kind: "reminder",
      status: "queued",
      recipient,
      invoiceId: id,
      paymentVersion: 1,
      outstandingHalere: 10000,
      actor: expect.stringContaining("REST"),
    });
    expect(await (await enqueue()).json()).toMatchObject({ id: delivery.id });
    expect(await invoke(page, "list_invoice_emails", { id })).toMatchObject({
      items: [{ id: delivery.id, kind: "reminder", message: data.message }],
    });
    await page.goto(path + "/nastaveni/propojene-aplikace");
    await checkConnections(page, "remind", 2, "Odesílat upomínky e-mailem");
  });
});

test.describe("manual invoice payments", () => {
  const paymentClient = { "x-test-client": "127.0.0.39" };
  test.use({ extraHTTPHeaders: paymentClient });

  test("invoice totals, payment notes and payment changes require distinct grants", async ({
    page,
    request,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const { organizationId, path, id, invoice } = await prepareInvoiceProfile(page);
    const issued = invoiceRecord.parse(
      await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() })
    );
    const version = issued.version;
    const initial = {
      paymentVersion: 0,
      status: "unpaid",
      paidHalere: 0,
      outstandingHalere: 15002,
      overpaidHalere: 0,
    };
    expect(await invoke(page, "list_invoice_payments", { id })).toMatchObject({
      version,
      items: [],
      settlement: initial,
    });
    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, paymentClient);
    const api = baseURL + "/api/v1";
    const invoices = { authorization: "Bearer " + (await connect(api, "issue")) };
    const reader = { authorization: "Bearer " + (await connect(api, "payments")) };
    const writer = { authorization: "Bearer " + (await connect(api, "record")) };
    const detail = "/api/v1/invoices/" + id;
    const payments = detail + "/payments";
    const reverse = payments + "/reverse";
    const payment = {
      version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: 5002,
      paidOn: issued.issueDate,
      method: "bank",
      note: "Soukromá poznámka k úhradě",
    };

    expect((await request.get(api + "/dashboard", { headers: reader })).status()).toBe(403);
    for (const headers of [invoices, reader]) {
      expect((await request.post(payments, { headers, data: payment })).status()).toBe(403);
    }
    for (const headers of [reader, writer]) {
      expect((await request.get(detail, { headers })).status()).toBe(403);
    }
    const record = () => request.post(payments, { headers: writer, data: payment });
    const recorded = await record();
    expect(recorded.status()).toBe(201);
    const entry = invoicePayment.parse(await recorded.json());
    expect(entry).toMatchObject({
      invoiceId: id,
      amountHalere: 5002,
      reversedAt: null,
      actor: expect.stringContaining("REST"),
    });
    expect(await (await record()).json()).toEqual(entry);
    const stale = await request.post(payments, {
      headers: writer,
      data: { ...payment, requestId: randomUUID() },
    });
    expect(stale.status()).toBe(409);

    const partial = {
      ...initial,
      status: "partial",
      paymentVersion: 1,
      paidHalere: 5002,
      outstandingHalere: 10000,
    };
    const summary = await (await request.get(detail, { headers: invoices })).json();
    expect(summary).toMatchObject({ invoice: issued, settlement: partial });
    expect(JSON.stringify(summary)).not.toContain(payment.note);
    for (const headers of [invoices, writer]) {
      expect((await request.get(payments, { headers })).status()).toBe(403);
    }
    const list = async () => (await request.get(payments, { headers: reader })).json();
    expect(await list()).toMatchObject({
      version,
      items: [{ id: entry.id, note: payment.note, amountHalere: 5002 }],
      settlement: partial,
    });

    const reversal = { version, paymentVersion: 1, paymentId: entry.id, requestId: randomUUID() };
    for (const headers of [invoices, reader]) {
      expect((await request.post(reverse, { headers, data: reversal })).status()).toBe(403);
    }
    const undo = () => request.post(reverse, { headers: writer, data: reversal });
    const reversed = await undo();
    expect(reversed.status()).toBe(201);
    const receipt = await reversed.json();
    expect(receipt).toEqual({ id: entry.id, invoiceId: id, reversedAt: expect.any(String) });
    expect(await (await undo()).json()).toEqual(receipt);
    expect(await list()).toMatchObject({
      version,
      items: [{ id: entry.id, note: payment.note, reversedAt: receipt.reversedAt }],
      settlement: { ...initial, paymentVersion: 2 },
    });

    const mcp = new URL("/mcp", baseURL);
    const token = await connect(mcp.href, "record");
    const clerk = new Client({ name: "payments", version: "0.1.0" });
    try {
      await clerk.connect(
        new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
      );
      const { tools } = await clerk.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "record_invoice_payment",
        "reverse_invoice_payment",
      ]);
      for (const tool of tools) {
        expect(tool.annotations).toMatchObject({ readOnlyHint: false, openWorldHint: false });
      }
      const cash = await clerk.callTool({
        name: "record_invoice_payment",
        arguments: {
          organizationId,
          id,
          version,
          paymentVersion: 2,
          requestId: randomUUID(),
          paidOn: issued.issueDate,
          amountHalere: 15002,
          method: "cash",
        },
      });
      expect(cash.structuredContent).toMatchObject({
        id: expect.any(String),
        amountHalere: 15002,
        note: "",
        actor: expect.stringContaining("MCP"),
      });
      const full = {
        ...initial,
        status: "paid",
        paymentVersion: 3,
        paidHalere: 15002,
        outstandingHalere: 0,
      };
      expect(await invoke(page, "list_invoice_payments", { id })).toMatchObject({
        settlement: full,
      });
      expect(await invoke(page, "read_invoice", { id })).toMatchObject({ settlement: full });
    } finally {
      await clerk.close();
    }

    await page.goto(path + "/nastaveni/propojene-aplikace");
    await checkConnections(page, "payments", 1, "Číst jednotlivé úhrady faktur");
    await checkConnections(page, "record", 2, "Zapisovat a rušit úhrady faktur");
  });
});

test.describe("dashboard access", () => {
  const dashboardClient = { "x-test-client": "127.0.0.40" };
  test.use({ extraHTTPHeaders: dashboardClient });

  test("a dashboard grant exposes the same summary across transports without underlying records", async ({
    page,
    request,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const { organizationId, path, id, invoice, customer, recipient, replyTo, bankAccount } =
      await prepareInvoiceProfile(page);
    const issued = invoiceRecord.parse(
      await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() })
    );
    const paymentNote = "Interní poznámka k převodu";
    await invoke(page, "record_invoice_payment", {
      id,
      version: issued.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: 5002,
      paidOn: issued.issueDate,
      method: "bank",
      note: paymentNote,
    });
    const expected = dashboardSchema.parse(await invoke(page, "read_dashboard"));
    expect(expected).toMatchObject({
      today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      customerCount: 1,
      draftCount: 0,
      outstanding: { count: 1, amountHalere: "10000" },
      overdue: { count: 0, amountHalere: "0", oldestDueDate: null },
      recent: [{ id, customerName: customer.name, paidHalere: 5002, outstandingHalere: 10000 }],
    });
    const period = {
      invoicedHalere: "15002",
      receivedHalere: "5002",
      invoiceCount: 1,
      paymentCount: 1,
    };
    expect(expected.months).toContainEqual({ ...period, period: issued.issueDate.slice(0, 7) });
    expect(expected.years).toContainEqual({ ...period, period: issued.issueDate.slice(0, 4) });
    const serialized = JSON.stringify(expected);
    for (const privateValue of [paymentNote, customer.note, recipient, replyTo, bankAccount]) {
      expect(serialized).not.toContain(privateValue);
    }

    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, dashboardClient);
    const api = baseURL + "/api/v1";
    const headers = { authorization: "Bearer " + (await connect(api, "dashboard")) };
    const response = await request.get(api + "/dashboard", { headers });
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual(expected);
    for (const resource of [
      "/notifications",
      "/notifications/count",
      "/invoices/activity",
      "/invoices/activity/rows?kind=received",
      "/billing-profile/vat-change/preview?vatStatus=payer",
      "/customers",
      "/invoices",
      "/invoices/summaries",
      "/invoices/customer-billing?customerId=" + customer.id,
      "/invoices/" + id + "/payments",
    ]) {
      expect((await request.get(api + resource, { headers })).status()).toBe(403);
    }
    const mcp = new URL("/mcp", baseURL);
    const token = await connect(mcp.href, "dashboard");
    const client = new Client({ name: "dashboard", version: "0.1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
      );
      const { tools } = await client.listTools();
      expect(tools).toMatchObject([
        {
          name: "read_dashboard",
          annotations: { readOnlyHint: true, openWorldHint: false },
        },
      ]);
      const summary = await client.callTool({
        name: "read_dashboard",
        arguments: { organizationId },
      });
      expect(summary.structuredContent).toEqual(expected);
      for (const name of ["download_invoice_pdf", "download_invoice_export"]) {
        expect(await client.callTool({ name, arguments: { id } })).toMatchObject({
          isError: true,
          structuredContent: { error: { code: "access_denied" } },
          content: [{ type: "text" }],
        });
      }
    } finally {
      await client.close();
    }
    await page.goto(path + "/nastaveni/propojene-aplikace");
    await checkConnections(page, "dashboard", 2, "Číst přehled fakturace");
  });
});

test.describe("period reports", () => {
  const reportClient = { "x-test-client": "127.0.0.212" };
  test.use({ extraHTTPHeaders: reportClient });
  test("UI, WebMCP, REST and MCP agree on activity and expose read-only alerts", async ({
    page,
    request,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const { path, id, invoice, customer } = await prepareInvoiceProfile(page);
    const year = Number(invoice.issueDate.slice(0, 4));
    const previous = invoiceRecord.parse(
      await invoke(page, "issue_invoice", {
        id,
        version: 0,
        requestId: randomUUID(),
        invoice: { ...invoice, issueDate: year - 1 + "-12-01", dueDate: year - 1 + "-12-15" },
      })
    );
    const payment = invoicePayment.parse(
      await invoke(page, "record_invoice_payment", {
        id,
        version: previous.version,
        paymentVersion: 0,
        requestId: randomUUID(),
        amountHalere: 5002,
        paidOn: invoice.issueDate,
        method: "bank",
      })
    );
    const current = invoiceRecord.parse(
      await invoke(page, "issue_invoice", {
        id: randomUUID(),
        version: 0,
        requestId: randomUUID(),
        invoice,
      })
    );
    await page.goto(path + "?period=month");
    const summary = page.getByRole("region", { name: "Souhrn faktur", exact: true });
    const titles = summary.locator('[data-slot="card-title"]');
    await expect(titles.nth(0)).toHaveText("150,02 Kč");
    await expect(titles.nth(1)).toHaveText("50,02 Kč");
    await summary.getByRole("button", { name: "Přijaté úhrady", exact: true }).click();
    await expect(
      summary.getByRole("region", { name: "Přijaté úhrady podle data platby" })
    ).toContainText(previous.number!);

    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, reportClient);
    const api = baseURL + "/api/v1";
    const headers = { authorization: "Bearer " + (await connect(api, "reports")) };
    const mcp = new URL("/mcp", baseURL);
    const token = await connect(mcp.href, "reports");
    const client = new Client({ name: "period reports", version: "0.1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
      );
      const { tools } = await client.listTools();
      const compare = async (
        name: string,
        resource: string,
        params: Record<string, string | boolean | number> = {}
      ) => {
        expect(tools.find((t) => t.name === name)?.annotations?.readOnlyHint, name).toBe(true);
        const web = await invoke(page, name, params);
        const response = await request.get(api + resource, { headers, params });
        expect(response.status(), name).toBe(200);
        expect(await response.json(), name).toEqual(web);
        const result = await client.callTool({ name, arguments: params });
        expect(result.isError, name).toBeFalsy();
        expect(result.structuredContent, name).toEqual(web);
        return web;
      };
      const window = { from: invoice.issueDate, to: invoice.issueDate };
      const dashboard = dashboardSchema.parse(
        await compare("read_dashboard", "/dashboard", { period: "month" })
      );
      expect(dashboard.totals).toEqual({
        count: 1,
        grossHalere: "15002",
        paidHalere: "5002",
        paymentCount: 1,
        refundCount: 0,
      });
      expect(await compare("read_dashboard", "/dashboard", window)).toMatchObject({
        ...window,
        period: "custom",
        totals: dashboard.totals,
      });
      expect(
        await compare("read_invoice_activity", "/invoices/activity", {
          ...window,
          customerId: customer.id,
        })
      ).toEqual({
        today: invoice.issueDate,
        ...window,
        ...dashboard.totals,
      });
      expect(
        await compare("read_invoice_activity_rows", "/invoices/activity/rows", {
          ...window,
          kind: "received",
          limit: 1,
        })
      ).toMatchObject({
        items: [
          {
            id,
            paymentId: payment.id,
            type: "payment",
            date: invoice.issueDate,
            amountHalere: "5002",
          },
        ],
        hasMore: false,
      });
      expect(
        await compare("read_invoice_activity_rows", "/invoices/activity/rows", {
          period: "month",
          kind: "invoiced",
        })
      ).toMatchObject({
        items: [{ id: current.id, type: "invoice", amountHalere: "15002" }],
        hasMore: false,
      });
      expect(
        await compare("read_customer_rankings", "/invoices/customer-rankings", window)
      ).toMatchObject({
        invoiced: dashboard.topCustomers,
        outstanding: [{ count: 2, amountHalere: "25002" }],
      });
      expect(await compare("list_notifications", "/notifications", { unreadOnly: true })).toEqual({
        items: [],
        more: false,
      });
      expect(await compare("count_notifications", "/notifications/count")).toEqual({ unread: 0 });
      expect(
        await compare("preview_vat_change", "/billing-profile/vat-change/preview", {
          vatStatus: "payer",
        })
      ).toEqual({ drafts: 0, recurring: 0 });
      // Newest issue dates must win even if older records are entered last.
      for (const n of [2, 3, 4, 5, 6]) {
        const issueDate = year - n + "-01-19";
        invoiceRecord.parse(
          await invoke(page, "issue_invoice", {
            id: randomUUID(),
            version: 0,
            requestId: randomUUID(),
            invoice: { ...invoice, issueDate, dueDate: issueDate },
          })
        );
      }
      const latest = invoiceSummaryList.parse(
        await compare("list_invoice_summaries", "/invoices/summaries", {
          status: "issued",
          limit: 5,
        })
      );
      expect(latest.items.map((i) => i.issueDate)).toEqual([
        current.issueDate,
        previous.issueDate,
        ...[2, 3, 4].map((n) => year - n + "-01-19"),
      ]);
      await page.goto(path);
      const recent = page.getByRole("region", { name: "Poslední faktury" }).getByRole("listitem");
      await expect(recent).toContainText(latest.items.map((i) => i.number!));
      for (const period of reportPeriod.options) {
        await page.goto(path + "?period=" + period);
        await expect(page.getByRole("combobox", { name: "Období fakturace a úhrad" })).toHaveValue(
          period
        );
        await expectTools(page, true);
        const d = dashboardSchema.parse(await compare("read_dashboard", "/dashboard", { period }));
        expect(d.recent.map((r) => r.id)).toEqual(latest.items.map((i) => i.id));
        const { today, from, to, totals } = d;
        expect(
          await compare("read_invoice_activity", "/invoices/activity", {
            period,
            customerId: customer.id,
          })
        ).toEqual({ today, from, to, ...totals });
        await expect(titles).toHaveText(
          [
            totals.grossHalere,
            totals.paidHalere,
            d.outstanding.amountHalere,
            d.overdue.amountHalere,
          ].map(amount)
        );
        expect(
          await compare("read_customer_rankings", "/invoices/customer-rankings", { period })
        ).toMatchObject({ from, to, invoiced: d.topCustomers });
        for (const kind of ["invoiced", "received"]) {
          const ids = new Set<string>();
          let total = 0n;
          for (let offset = 0; offset < 10; offset += 3) {
            const result = invoiceActivityRows.parse(
              await compare("read_invoice_activity_rows", "/invoices/activity/rows", {
                period,
                kind,
                limit: 3,
                offset,
                customerId: customer.id,
              })
            );
            for (const item of result.items) {
              const key = "paymentId" in item ? item.paymentId : item.id;
              expect(ids.has(key)).toBe(false);
              ids.add(key);
              total += BigInt(item.amountHalere);
            }
            if (!result.hasMore) break;
            expect(result.items).toHaveLength(3);
          }
          expect(ids.size).toBe(
            kind === "invoiced" ? totals.count : totals.paymentCount + totals.refundCount
          );
          expect(String(total)).toBe(kind === "invoiced" ? totals.grossHalere : totals.paidHalere);
        }
      }
      for (const resource of ["/dashboard", "/invoices/activity", "/invoices/customer-rankings"]) {
        expect(
          (
            await request.get(api + resource, { headers, params: { ...window, period: "year" } })
          ).status()
        ).toBe(400);
      }
    } finally {
      await client.close();
    }
  });
});

test.describe("delegated credits", () => {
  const creditClient = { "x-test-client": "127.0.0.82" };
  test.use({ extraHTTPHeaders: creditClient });
  test("requires a separate grant and shares the same credit receipt across REST and MCP", async ({
    page,
    request,
    baseURL,
  }) => {
    const { id, invoice, organizationId } = await prepareInvoiceProfile(page);
    const original = invoiceRecord.parse(
      await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() })
    );
    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, creditClient);
    const api = baseURL + "/api/v1";
    const post = async (token: string) =>
      request.post("/api/v1/invoices/" + id + "/credits", {
        headers: { authorization: "Bearer " + token },
        data,
      });
    const data = {
      version: original.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      issueDate: original.issueDate,
      taxDate: "",
      reason: "Sleva",
      lines: [{ id: original.items[0].id, netHalere: 1000 }],
    };
    expect((await post(await connect(api, "correct"))).status()).toBe(403);
    const creditToken = await connect(api, "credit");
    const headers = { authorization: "Bearer " + creditToken };
    const preview = await request.post(api + "/invoices/" + id + "/credits/preview", {
      headers,
      data,
    });
    expect(preview.status()).toBe(200);
    const projected = await preview.json();
    expect(projected).toMatchObject({
      type: "cancellation",
      totals: { grossHalere: -1000 },
      settlementBefore: { outstandingHalere: 15002 },
      settlementAfter: { outstandingHalere: 14002 },
    });
    expect(await invoke(page, "preview_credit_note", { ...data, id })).toEqual(projected);
    expect(await invoke(page, "list_invoices")).toMatchObject({ total: 1 });
    const response = await post(creditToken);
    expect(response.status()).toBe(201);
    const credit = invoiceRecord.parse(await response.json());
    expect(credit.credit?.originalId).toBe(id);
    expect(credit.number).toBe(projected.number);
    const url = new URL("/mcp", baseURL);
    const token = await connect(url.href, "credit");
    const client = new Client({ name: "credits", version: "0.1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(url, { authProvider: { token: async () => token } })
      );
      const { tools } = await client.listTools();
      expect(tools.find((t) => t.name === "issue_credit_note")?.annotations).toMatchObject({
        readOnlyHint: false,
        openWorldHint: false,
      });
      expect(
        tools.some((t) => t.name === "correct_invoice" || t.name === "record_invoice_payment")
      ).toBe(false);
      const retry = await client.callTool({
        name: "issue_credit_note",
        arguments: { organizationId, id, ...data },
      });
      expect(retry.structuredContent).toEqual(credit);
      expect(await invoke(page, "read_invoice", { id })).toMatchObject({
        invoice: original,
        credits: [{ id: credit.id }],
        settlement: { outstandingHalere: 14002 },
      });
    } finally {
      await client.close();
    }
  });
});

test.describe("invoice review permissions", () => {
  const reviewClient = { "x-test-client": "127.0.0.85" };
  test.use({ extraHTTPHeaders: reviewClient });

  test("REST and MCP keep invoice corrections separate from locks and private notes", async ({
    page,
    request,
    baseURL,
  }) => {
    test.setTimeout(60_000);
    const { organizationId, path, id, invoice } = await prepareInvoiceProfile(page);
    const issued = invoiceRecord.parse(
      await invoke(page, "issue_invoice", { id, version: 0, invoice, requestId: randomUUID() })
    );
    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, reviewClient);
    const headers = { authorization: "Bearer " + (await connect(baseURL + "/api/v1", "review")) };
    const writer = { authorization: "Bearer " + (await connect(baseURL + "/api/v1", "correct")) };
    const url = "/api/v1/invoices/" + id;
    const lock = { version: issued.version, lockVersion: 0, requestId: randomUUID(), locked: true };
    const note = { noteId: randomUUID(), version: 0, text: "Kontrola uzavřena." };
    expect((await request.get(url, { headers })).status()).toBe(403);
    expect((await request.put(url + "/lock", { headers: writer, data: lock })).status()).toBe(403);
    expect((await request.put(url + "/notes", { headers: writer, data: note })).status()).toBe(403);
    const locked = await request.put(url + "/lock", { headers, data: lock });
    expect(locked.status()).toBe(200);
    expect(await locked.json()).toMatchObject({ id, lockVersion: 1, lockedAt: expect.any(String) });
    const saved = await request.put(url + "/notes", { headers, data: note });
    expect(await saved.json()).toEqual({ id: note.noteId, version: 1 });
    expect((await request.get(url + "/notes", { headers: writer })).status()).toBe(403);
    const detail = await (await request.get(url, { headers: writer })).json();
    expect(detail).toMatchObject({ invoice: issued, lockVersion: 1 });
    expect(JSON.stringify(detail)).not.toContain(note.text);
    const correction = {
      version: issued.version,
      requestId: randomUUID(),
      invoice: { ...invoice, note: "Děkuji." },
    };
    const correct = () => request.post(url + "/corrections", { headers: writer, data: correction });
    expect((await correct()).status()).toBe(409);

    const mcp = new URL("/mcp", baseURL);
    const token = await connect(mcp.href, "review");
    const client = new Client({ name: "review", version: "0.1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
      );
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "list_invoice_notes",
        "save_invoice_note",
        "set_invoice_lock",
      ]);
      const list = await client.callTool({
        name: "list_invoice_notes",
        arguments: { organizationId, id },
      });
      expect(list.structuredContent).toMatchObject({
        items: [{ id: note.noteId, text: note.text, own: true }],
      });
      const unlock = await client.callTool({
        name: "set_invoice_lock",
        arguments: {
          organizationId,
          id,
          ...lock,
          lockVersion: 1,
          locked: false,
          requestId: randomUUID(),
        },
      });
      expect(unlock.structuredContent).toEqual({ id, lockVersion: 2, lockedAt: null });
    } finally {
      await client.close();
    }
    expect((await correct()).ok()).toBe(true);
    await page.goto(path + "/nastaveni/propojene-aplikace");
    await checkConnections(
      page,
      "review",
      2,
      "Zamykat a odemykat vystavené doklady",
      "Číst interní poznámky u dokladů"
    );
  });
});

test.describe("delegated supplier", () => {
  const supplierClient = { "x-test-client": "127.0.0.99" };
  test.use({ extraHTTPHeaders: supplierClient });
  test("REST limits billing profile updates to the explicitly delegated fields and checks the current version", async ({
    page,
    request,
    baseURL,
  }) => {
    const { organizationId, bankAccount } = await prepareInvoiceProfile(page);
    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, supplierClient);
    const api = baseURL + "/api/v1";
    const url = api + "/billing-profile";
    const headers = { authorization: "Bearer " + (await connect(api, "supplier")) };
    const get = await request.get(url, { headers });
    expect(get.status()).toBe(200);
    const profile = await get.json();
    expect(profile).toMatchObject({ organizationId, city: "Plzeň" });
    expect(profile).not.toHaveProperty("bankAccount");
    const lookup = await request.post(url + "/ares", { headers, data: { ico: "00123456" } });
    expect(await lookup.json()).toMatchObject({
      status: "found",
      name: "Zkušební dílna",
      city: "Brno",
    });
    expect(await (await request.get(url, { headers })).json()).toEqual(profile);
    const data = { version: profile.version, changes: { name: "Zkušební dílna", city: "Brno" } };
    const old = { authorization: "Bearer " + (await connect(api, "issue")) };
    expect((await request.patch(url, { headers: old, data })).status()).toBe(403);
    expect(
      (await request.patch(url, { headers, data: { ...data, changes: { bankAccount } } })).status()
    ).toBe(400);
    const patch = await request.patch(url, { headers, data });
    expect(patch.status()).toBe(200);
    expect(await patch.json()).toEqual({
      ...profile,
      ...data.changes,
      version: profile.version + 1,
    });
    expect((await request.patch(url, { headers, data })).status()).toBe(409);
    expect(await invoke(page, "read_billing_profile")).toMatchObject({
      ...data.changes,
      version: profile.version + 1,
    });
    expect(await invoke(page, "prepare_invoice")).toMatchObject({
      supplier: { fields: { ...data.changes, bankAccount } },
    });
  });
});

test.describe("delegated previews", () => {
  const client = { "x-test-client": "127.0.0.177" };
  test.use({ extraHTTPHeaders: client });
  test("REST and WebMCP find and copy a draft and preview the next recurring invoice without issuing it", async ({
    page,
    request,
    baseURL,
  }) => {
    const business = await prepareInvoiceProfile(page);
    const { id, invoice } = business;
    await invoke(page, "save_invoice_draft", { id, version: 0, invoice, requestId: randomUUID() });
    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, client);
    const api = baseURL + "/api/v1";
    const headers = { authorization: "Bearer " + (await connect(api, "prepare")) };
    const sorted = await request.get(api + "/invoices?sort=amount&direction=desc&limit=1", {
      headers,
    });
    expect(await sorted.json()).toMatchObject({ items: [{ id }] });
    for (const suffix of [
      "sort=amount",
      "direction=desc",
      "sort=amount&direction=bad",
      "sort=unknown&direction=asc",
    ]) {
      expect((await request.get(api + "/invoices?" + suffix, { headers })).status(), suffix).toBe(
        400
      );
    }
    const search = { search: "Oprava", limit: 1, offset: 0 };
    const result = await request.get(api + "/search", { headers, params: search });
    expect(result.status()).toBe(200);
    const found = await result.json();
    expect(found).toMatchObject({ items: [{ id, view: "invoices" }] });
    expect(await invoke(page, "search_workspace", search)).toEqual(found);
    const copy = await request.get(api + "/invoices/" + id + "/copy", { headers });
    expect(copy.status()).toBe(200);
    const expected = {
      sourceVersion: 1,
      warnings: [],
      draft: { items: [{ name: "Oprava", priceHalere: 10001 }] },
    };
    expect(await copy.json()).toMatchObject(expected);
    expect(await invoke(page, "prepare_invoice_copy", { id })).toMatchObject(expected);
    const template = recurringInput(business);
    const { id: templateId, ...data } = template;
    const url = api + "/recurring-invoices/" + templateId + "/preview";
    const preview = await request.post(url, { headers, data });
    expect(preview.status()).toBe(200);
    const summary = { issuesOnSave: true, sendTime: null, totals: { grossHalere: 15002 } };
    const scheduled = { ...data, sendTime: "00:00", expectedRecipient: business.customer.email };
    expect((await request.post(url, { headers, data: scheduled })).status()).toBe(403);
    expect(
      (
        await request.put(api + "/recurring-invoices/" + templateId, { headers, data: scheduled })
      ).status()
    ).toBe(403);
    expect(
      await invoke(page, "preview_recurring_invoice", { id: templateId, ...scheduled })
    ).toMatchObject({
      sendTime: "00:00",
      issuesOnSave: true,
    });
    expect(await preview.json()).toMatchObject(summary);
    expect(await invoke(page, "preview_recurring_invoice", template)).toMatchObject(summary);
    const pdf = await request.post(url, {
      headers: { ...headers, accept: "application/pdf" },
      data,
    });
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    expect(await invoke(page, "list_recurring_invoices")).toMatchObject({ total: 0 });
    expect(await invoke(page, "list_invoices")).toMatchObject({
      total: 1,
      items: [{ id, status: "draft" }],
    });
  });
});

test.describe("import verification", () => {
  const headers = { "x-test-client": "127.0.0.194" };
  test.use({ extraHTTPHeaders: headers });
  test("explains missing MCP tools without granting read access to an invoice writer", async ({
    page,
    request,
    baseURL,
  }) => {
    const { path } = await prepareInvoiceProfile(page);
    await using callback = createServer((_request, response) => response.end("OK"));
    const connect = await invoiceConsent(page, request, callback, headers);
    const mcp = new URL("/mcp", baseURL);
    const writeOnly = await connect(mcp.href, "writeOnly");
    const issuer = await connect(mcp.href, "issue");
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(path + "/nastaveni/propojene-aplikace");
    const edit = page.getByRole("button", { name: /Upravit oprávnění Invoice issue/ });
    const permissions = page.getByRole("dialog", { name: /Invoice issue/ });
    await edit.click();
    await permissions.getByRole("checkbox", { name: "Čtení" }).click();
    await permissions.getByRole("button", { name: "Uložit změny" }).click();
    await expect(permissions).toBeHidden();

    // The second token still contains invoice:read. MCP instructions must use
    // the same live permission set as tools/list, not just the signed claims.
    const missing = [
      "preview_invoice_import",
      "list_invoices",
      "list_invoice_payments",
      "read_dashboard",
    ];
    for (const token of [writeOnly, issuer]) {
      const writer = new Client({ name: "importer", version: "0.1.0" });
      try {
        await writer.connect(
          new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
        );
        const tools = (await writer.listTools()).tools.map((tool) => tool.name);
        expect(tools).toContain("import_invoice");
        for (const name of missing) {
          expect(tools).not.toContain(name);
          expect(writer.getInstructions()).toContain(name);
        }
        expect(writer.getInstructions()).toContain("Moje propojení");
        expect(writer.getInstructions()).not.toContain("supplier:read");
      } finally {
        await writer.close();
      }
    }

    await edit.click();
    await permissions.getByRole("button", { name: "Doplnit čtení pro import" }).click();
    await expect(permissions).toContainText("Pro kontrolu importu chybí čtení úhrad, přehledu.");
    await permissions.getByRole("button", { name: "Uložit změny" }).click();
    await expect(permissions).toBeHidden();
    await page.getByRole("button", { name: /Upravit oprávnění Invoice writeOnly/ }).click();
    const dialog = page.getByRole("dialog", { name: /Invoice writeOnly/ });
    await expect(dialog).toContainText("ke stejnému profilu");
    await expect(dialog.getByRole("button", { name: "Doplnit čtení pro import" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Jen čtení" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: /^(Zapnout|Vypnout) vše$/ })).toHaveCount(0);
    const write = dialog.getByRole("checkbox", { name: "Zápis" });
    await write.uncheck();
    await expect(dialog.getByText(/Vyberte alespoň jednu činnost/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Uložit změny" })).toBeDisabled();
    await write.check();
    const details = dialog.locator("details").filter({ hasText: "list_invoices" });
    await expect(details.getByText(/list_invoices/)).toBeHidden();
    await details.locator("summary").press("Enter");
    for (const name of [...missing, "read_billing_profile"])
      await expect(details.getByText(name, { exact: false })).toBeVisible();
    await expect(details).toContainText("K importu ho nepotřebujete");
    expect(await details.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  });
});

test.describe("delegated configuration", () => {
  const adminClient = { "x-test-client": "127.0.0.228" };
  test.use({ extraHTTPHeaders: adminClient });
  test("REST and MCP share defaults and require signed-in confirmation of sensitive proposals", async ({
    page,
    request,
    baseURL,
  }) => {
    test.setTimeout(90000);
    const { path, password, bankAccount } = await prepareInvoiceProfile(page);
    await using callback = createServer((_req, res) => res.end("OK"));
    const connect = await invoiceConsent(page, request, callback, adminClient);
    const api = baseURL + "/api/v1";
    const headers = { authorization: "Bearer " + (await connect(api, "admin")) };
    const mcp = new URL("/mcp", baseURL);
    const token = await connect(mcp.href, "admin");
    const client = new Client({ name: "configuration", version: "1.0.0" });
    async function call(name: string, args: Record<string, unknown> = {}) {
      const res = await client.callTool({ name, arguments: args });
      expect(res.isError, name).toBeFalsy();
      return z.record(z.string(), z.unknown()).parse(res.structuredContent);
    }
    async function get(resource: string) {
      const res = await request.get(api + resource, { headers });
      expect(res.status(), resource).toBe(200);
      return res.json();
    }
    async function propose(resource: string, change: object) {
      const res = await request.post(api + "/" + resource + "-changes", {
        headers,
        data: { change },
      });
      expect(res.status(), resource).toBe(201);
      return res.json();
    }
    const go = async (url: string) => {
      expect(new URL(url).origin).toBe(baseURL);
      await page.goto(url);
      await expect(page.getByRole("button", { name: "Potvrdit změnu" })).toBeVisible();
    };
    const approve = async (value: string = password) => {
      await page.getByLabel("Současné heslo").fill(value);
      await page.getByRole("button", { name: "Potvrdit změnu" }).click();
    };
    try {
      await client.connect(
        new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
      );
      const settings = await get("/invoice-settings");
      expect(await call("read_invoice_settings")).toEqual(settings);
      const change = {
        version: settings.version,
        accountingVersion: settings.accountingVersion,
        seriesYear: settings.seriesYear,
        changes: { defaults: { dueDays: 31 } },
      };
      expect(await call("preview_invoice_settings", change)).toMatchObject({
        after: { defaults: { dueDays: 31 } },
      });
      const saved = await request.patch(api + "/invoice-settings", { headers, data: change });
      expect(saved.status()).toBe(200);
      expect(await call("read_invoice_settings")).toEqual(await saved.json());
      const prefs = await get("/preferences");
      const updated = await call("update_preferences", {
        version: prefs.version,
        digestKinds: ["delivery"],
        defaults: { overview: "month", theme: "dark" },
      });
      expect(await get("/preferences")).toEqual(updated);
      await page.goto(path);
      await expect(page.getByRole("combobox", { name: "Období fakturace a úhrad" })).toHaveValue(
        "month"
      );
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expectTools(page, true);
      const webPrefs = await invoke(page, "update_preferences", {
        version: updated.version,
        defaults: { overview: "previousQuarter", theme: "light" },
      });
      expect(await get("/preferences")).toEqual(webPrefs);
      await expect(page.getByRole("combobox", { name: "Období fakturace a úhrad" })).toHaveValue(
        "previousQuarter"
      );
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await page.goto(path + "/upozorneni");
      await page.getByRole("button", { name: /Ranní souhrn/ }).click();
      const digest = page.getByRole("dialog", { name: "Ranní souhrn" });
      await expect(digest.getByRole("checkbox", { checked: true })).toHaveCount(1);
      const disabled = await call("update_preferences", {
        version: (await get("/preferences")).version,
        digestKinds: [],
      });
      await digest.getByRole("button", { name: "Uložit" }).click();
      await expect(digest.getByRole("alert")).toContainText("Nastavení se mezitím změnilo");
      await expect(digest.getByRole("checkbox", { checked: true })).toHaveCount(0);
      expect(await get("/preferences")).toEqual(disabled);
      const bank = await get("/bank-settings");
      expect(await call("read_bank_settings")).toEqual(bank);
      const replacement = "123457/3030";
      const pending = await call("request_bank_change", {
        change: { action: "accounts", version: bank.version, bankAccount: replacement },
      });
      expect(pending.status).toBe("pending");
      expect((await get("/bank-settings")).bankAccount).toBe(bankAccount);
      expect((await request.get(api + "/bank-changes/" + pending.id, { headers })).status()).toBe(
        404
      );
      await go(String(pending.approvalUrl));
      await expect(page.getByText(replacement, { exact: true })).toBeVisible();
      await approve("invalid");
      await expect(page.getByText(/Zkontrolujte heslo/)).toBeVisible();
      expect((await get("/bank-settings")).bankAccount).toBe(bankAccount);
      await approve();
      await expect(page.getByText("Změna je uložená.")).toBeVisible();
      expect(await call("read_bank_change", { id: pending.id })).toMatchObject({
        status: "approved",
      });
      expect((await get("/bank-settings")).bankAccount).toBe(replacement);
      await page.goto(String(pending.approvalUrl));
      await expect(page.getByRole("button", { name: "Potvrdit změnu" })).toHaveCount(0);
      const link = await propose("bank", {
        action: "connect",
        account: replacement,
        autoMatch: true,
        trackBalance: false,
      });
      await page.setViewportSize({ width: 320, height: 780 });
      await go(link.approvalUrl);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        320
      );
      await approve();
      await expect(page.getByText("Změna je uložená.")).toBeVisible();
      const connected = await call("read_bank_settings");
      expect(connected).toEqual(await get("/bank-settings"));
      expect(connected).toMatchObject({
        connections: [{ account: replacement, autoMatch: true, trackBalance: false }],
      });
      expect(JSON.stringify(connected)).not.toContain("aviza.example.test");
      const invite = await propose("team", {
        action: "invite",
        role: "accountant",
        email: randomUUID() + "@example.test",
      });
      expect((await get("/team")).invitations).toHaveLength(0);
      await go(invite.approvalUrl);
      await approve();
      await expect(page.getByText("Pozvánku jsme odeslali.")).toBeVisible();
      const team = await get("/team");
      expect(team.invitations).toHaveLength(1);
      expect(await call("read_team")).toEqual(team);
      const cancel = await propose("team", {
        action: "cancel",
        invitationId: team.invitations[0].id,
      });
      await go(cancel.approvalUrl);
      await page.getByRole("button", { name: "Zamítnout" }).click();
      await expect(page.getByText("Žádost jste zamítli.")).toBeVisible();
      expect(await get("/team-changes/" + cancel.id)).toMatchObject({ status: "rejected" });
      expect((await get("/team")).invitations).toHaveLength(1);
      const access = await get("/security");
      const target = access.grants.find((g: { resource: string }) => g.resource === mcp.href);
      const revoke = await propose("security", {
        action: "revoke",
        grantId: target.id,
        version: target.version,
      });
      await go(revoke.approvalUrl);
      await approve();
      await expect(page.getByText("Změna je uložená.")).toBeVisible();
      expect((await get("/security")).grants).toHaveLength(1);
      expect(await get("/security-changes/" + revoke.id)).toMatchObject({ status: "approved" });
    } finally {
      await client.close();
    }
  });
});
