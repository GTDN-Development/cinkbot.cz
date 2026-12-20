import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { customerRecord } from "@cinkbot/core/directory";
import { copyCustomer, invoiceInput, invoiceRecord } from "@cinkbot/core/invoice";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test } from "@playwright/test";
import { currentProfile } from "./profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.9" } });

test("WebMCP drafts, REST issues once and a read-only MCP agent can inspect the same invoice", async ({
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
  await page.goto(path + "/faktury");
  await expectTools(page, true);

  const id = randomUUID();
  const customer = customerRecord.parse(
    await invoke(page, "create_customer", {
      name: "Šicí dílna",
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

  // Give separate integrations distinct invoice permissions through the real consent screen.
  await using callback = createServer((_request, response) => response.end("OK"));
  callback.listen(0, "127.0.0.1");
  await once(callback, "listening");
  const address = callback.address();
  if (!address || typeof address === "string") throw new Error("Missing callback address");
  const redirect_uri = "http://127.0.0.1:" + address.port + "/callback";
  const consent = await page.context().newPage();
  const scope = "invoice:read invoice:write";

  async function connect(resource: string, write: boolean) {
    const registration = await request.post("/api/auth/oauth2/register", {
      data: {
        client_name: write ? "Invoice editor" : "Invoice reader",
        application_type: "native",
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code"],
        response_types: ["code"],
        scope,
      },
    });
    expect(registration.ok()).toBeTruthy();
    const { client_id } = await registration.json();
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
    const issue = consent.getByRole("switch", { name: /vystavovat faktury/ });
    await expect(read).not.toBeChecked();
    await expect(issue).not.toBeChecked();
    await read.click();
    if (write) await issue.click();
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
    expect(token.scope).toBe(write ? scope : "invoice:read");
    return token.access_token as string;
  }

  const headers = { authorization: "Bearer " + (await connect(baseURL + "/api/v1", true)) };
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

  const mcp = new URL("/mcp", baseURL);
  const token = await connect(mcp.href, false);
  const reader = new Client({ name: "reader", version: "0.1.0" });
  try {
    await reader.connect(
      new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => token } })
    );
    const { tools } = await reader.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(["list_invoices", "read_invoice"]);
    const read = await reader.callTool({ name: "read_invoice", arguments: { organizationId, id } });
    expect(read.structuredContent).toMatchObject({
      invoice: issued,
      events: [
        { type: "issued", actor: expect.stringContaining("REST") },
        { type: "created", actor: expect.stringContaining("WebMCP") },
      ],
    });
    expect(JSON.stringify(read.structuredContent)).not.toContain(customer.note);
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
});
