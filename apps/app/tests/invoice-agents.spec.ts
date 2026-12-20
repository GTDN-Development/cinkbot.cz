import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { customerRecord } from "@cinkbot/core/directory";
import { copyCustomer, invoiceInput, invoiceRecord } from "@cinkbot/core/invoice";
import { invoiceDelivery, invoiceEmailForm } from "@cinkbot/core/invoice-email";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test } from "@playwright/test";
import { currentProfile } from "./profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.9" } });

test("REST, MCP and WebMCP separate invoice creation, corrections, email and read access", async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(60_000);
  await installToolManager(page);
  await page.goto("/registrace");
  await page.getByLabel("Jméno a příjmení").fill("Test faktur");
  await page.getByLabel("E-mail").fill("invoice-tools-" + randomUUID() + "@example.test");
  await page.getByLabel("Heslo").fill(randomUUID());
  await page.getByRole("button", { name: "Vytvořit účet" }).click();
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await page.getByLabel("IČO", { exact: true }).fill("12345678");
  await page.getByLabel("Ulice a číslo").fill("Příkladná 7");
  await page.getByLabel("PSČ").fill("301 00");
  await page.getByLabel("Obec").fill("Plzeň");
  await page.getByRole("button", { name: "Pokračovat" }).click();
  const bankAccount = "123457/0710";
  await page.getByLabel("Číslo účtu a kód banky").fill(bankAccount);
  await page.getByRole("button", { name: "Uložit profil" }).click();
  await expect(page.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
  const { id: organizationId, path } = await currentProfile(page);
  const replyTo = "billing@example.test";
  const recipient = "invoice-agent-" + randomUUID() + "@example.test";
  await page.goto(path + "/nastaveni/fakturacni-udaje");
  await page.getByLabel("E-mail na faktuře").fill(replyTo);
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await page.goto(path + "/faktury");
  await expectTools(page, true);

  const id = randomUUID();
  const customer = customerRecord.parse(
    await invoke(page, "create_customer", {
      name: "Šicí dílna",
      email: recipient,
      note: "Soukromá poznámka",
    })
  );
  const invoice = invoiceInput.parse({
    ...invoiceInput.parse(await invoke(page, "prepare_invoice")),
    customer: copyCustomer(organizationId, customer),
    paymentMethod: "bank",
    appearance: { template: "bold-v1", color: "forest", qrPayment: true },
    items: [
      {
        id: randomUUID(),
        sourceId: null,
        sourceVersion: null,
        name: "Oprava",
        description: "",
        quantity: "1,5",
        unit: "hod",
        priceHalere: 10001,
        vatRate: 0,
      },
    ],
  });
  const draft = { id, version: 0, invoice };
  expect(await invoke(page, "preview_invoice", draft)).toMatchObject({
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

  // Give separate integrations distinct invoice permissions through the real consent screen.
  await using callback = createServer((_request, response) => response.end("OK"));
  callback.listen(0, "127.0.0.1");
  await once(callback, "listening");
  const address = callback.address();
  if (!address || typeof address === "string") throw new Error("Missing callback address");
  const redirect_uri = "http://127.0.0.1:" + address.port + "/callback";
  const consent = await page.context().newPage();
  const scope =
    "invoice:read invoice:emails:read invoice:write invoice:corrections:write invoice:send";
  type Access = "read" | "history" | "issue" | "correct" | "send";
  const clients = new Map<Access, string>();

  async function register(access: Access) {
    const existing = clients.get(access);
    if (existing) return existing;
    const registration = await request.post("/api/auth/oauth2/register", {
      data: {
        client_name: "Invoice " + access,
        application_type: "native",
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code"],
        response_types: ["code"],
        scope,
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
      scope,
      state,
      redirect_uri,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(code_verifier).digest("base64url"),
    });
    await consent.goto("/api/auth/oauth2/authorize?" + query);
    const read = consent.getByRole("switch", { name: /Číst faktury/ });
    const history = consent.getByRole("switch", { name: "Číst historii e-mailů s fakturami" });
    const issue = consent.getByRole("switch", { name: /vystavovat faktury/ });
    const correct = consent.getByRole("switch", { name: "Opravovat vystavené faktury" });
    const email = consent.getByRole("switch", { name: "Odesílat faktury e-mailem" });
    await expect(read).not.toBeChecked();
    await expect(history).not.toBeChecked();
    await expect(history).toHaveAccessibleDescription(/příjemce.*celé texty zpráv/);
    await expect(issue).not.toBeChecked();
    await expect(correct).not.toBeChecked();
    await expect(email).not.toBeChecked();
    await expect(email).toHaveAccessibleDescription(/bez dalšího potvrzení.*PDF.*jinou adresu/);
    await expect(correct).toHaveAccessibleDescription(/částku nebo bankovní účet/);
    if (access === "send") await email.click();
    else if (access === "history") await history.click();
    else await read.click();
    if (access === "issue") await issue.click();
    if (access === "correct") await correct.click();
    await consent.getByRole("button", { name: "Povolit přístup" }).click();
    await consent.waitForURL((url) => url.href.startsWith(redirect_uri + "?"));
    const result = new URL(consent.url()).searchParams;
    expect(result.get("state")).toBe(state);
    const exchange = await request.post("/api/auth/oauth2/token", {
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
    const granted = {
      read: "invoice:read",
      history: "invoice:emails:read",
      issue: "invoice:read invoice:write",
      correct: "invoice:read invoice:corrections:write",
      send: "invoice:send",
    };
    expect(token.scope).toBe(granted[access]);
    return token.access_token as string;
  }

  const headers = { authorization: "Bearer " + (await connect(baseURL + "/api/v1", "issue")) };
  const url = "/api/v1/invoices/" + id;
  expect((await request.get("/api/v1/customers", { headers })).status()).toBe(403);
  const accounts = await request.get("/api/v1/invoices/bank-accounts", { headers });
  expect(accounts.status()).toBe(200);
  expect(await accounts.json()).toEqual({ bankAccount, additionalBankAccounts: [] });
  const rejected = await request.post(url + "/preview", {
    headers,
    data: { version: 1, invoice: { ...invoice, bankAccountOverride: "87654321/0300" } },
  });
  expect(rejected.status()).toBe(409);
  const pdfHeaders = { ...headers, accept: "application/pdf" };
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
  const pdf = await request.get(url, { headers: pdfHeaders });
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect(pdf.headers()["content-disposition"]).toContain(issued.number);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect((await request.delete(url, { headers, data: { version: 2 } })).status()).toBe(409);
  expect(
    await invoke(page, "save_invoice_draft", { id, ...issue, requestId: randomUUID() })
  ).toMatchObject({ code: "conflict" });
  const results = await request.get("/api/v1/invoices?status=issued&search=sici", { headers });
  expect(await results.json()).toMatchObject({ total: 1, draftCount: 0, items: [{ id }] });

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
    expect(tools.map((tool) => tool.name).sort()).toEqual(["list_invoices", "read_invoice"]);
    const sent = await reader.callTool({
      name: "list_invoice_emails",
      arguments: { organizationId, id },
    });
    expect(sent.structuredContent).toMatchObject({ error: { code: "access_denied" } });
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
  await expect(page.getByText("Odesílání faktur e-mailem", { exact: false })).toHaveCount(2);
  await expect(page.getByText("Čtení historie e-mailů s fakturami", { exact: false })).toHaveCount(
    1
  );
});
