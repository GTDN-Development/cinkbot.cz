import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { renumberPreview } from "@cinkbot/core/invoice";
import { customerCorrectionPreview } from "@cinkbot/core/customer-corrections";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { register } from "./auth.ts";
import { currentProfile } from "./profile.ts";

const headers = { "x-test-client": "127.0.0.88" };
test.use({ extraHTTPHeaders: headers });

function submittedScopes(page: Page) {
  return page
    .locator("form")
    .evaluate((form: HTMLFormElement) => new FormData(form).getAll("scope").map(String).sort());
}

test("MCP clients use independent grants and only the checked permissions", async ({
  page,
  request,
  baseURL,
}) => {
  const resource = baseURL + "/mcp";
  const discovery = await request.get("/.well-known/oauth-authorization-server/api/auth");
  const metadata = await discovery.json();
  expect(metadata.registration_endpoint).toBe(baseURL + "/api/auth/oauth2/register");
  const scopes: string[] = metadata.scopes_supported;
  const readScopes = scopes.filter((scope) => scope.endsWith(":read"));
  const refresh = (client_id: string, refresh_token: string) =>
    request.post(metadata.token_endpoint, {
      headers,
      form: { grant_type: "refresh_token", client_id, refresh_token, resource },
    });
  let codexRefresh: [string, string] | undefined;
  const callbacks = [
    ["Codex", "http://127.0.0.1:51312/callback", "none"],
    ["Claude", "https://claude.ai/api/mcp/auth_callback", "none"],
    ["ChatGPT", "https://chatgpt.com/connector_platform_oauth_redirect", "client_secret_post"],
    [
      "Grok Bot / Cursor",
      "https://www.cursor.com/agents/mcp/oauth/callback",
      "none",
      "http://localhost:8787/callback",
    ],
    [
      "Visual Studio Code",
      "https://vscode.dev/redirect",
      "none",
      "https://insiders.vscode.dev/redirect",
      "http://127.0.0.1/",
      "http://127.0.0.1:33418/",
    ],
  ];
  test.setTimeout(60_000);
  const business = await prepareInvoiceProfile(page);
  const original = {
    id: business.id,
    requestId: randomUUID(),
    externalId: "12345",
    source: "archivace",
    number: "FB20250001",
    variableSymbol: "0000000123",
    tags: [{ name: "archivace", color: "#cc00aa" }],
    invoice: {
      ...business.invoice,
      issueDate: "2025-01-02",
      dueDate: "2025-01-16",
      supplier: {
        ...business.invoice.supplier,
        fields: { ...business.invoice.supplier.fields, name: "Původní jméno" },
      },
      customer: {
        ...business.invoice.customer,
        fields: { ...business.invoice.customer!.fields, city: "Praha", dic: "SKUPINOVE_DPH" },
      },
    },
  };
  async function checkMigration(access: string, initial: boolean) {
    const client = new Client({ name: "migration", version: "1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(resource), {
          authProvider: { token: async () => access },
        })
      );
      const names = (await client.listTools()).tools.map((t) => t.name).sort();
      const call = async (name: string, args: Record<string, unknown> = {}) => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, name + " failed").toBeFalsy();
        return result.structuredContent;
      };
      // Replay the identical import across refresh. It must not recreate or retag the invoice.
      expect(await call("import_invoice", original)).toMatchObject({
        number: original.number,
        variableSymbol: original.variableSymbol,
        version: 1,
      });
      for (const [name, args] of Object.entries({
        read_dashboard: {},
        list_invoices: { tag: "archivace", source: "archivace", externalId: "12345" },
        read_invoice: { id: business.id },
        export_invoices: { from: "2025-01-01", to: "2025-12-31", tag: "archivace" },
        list_invoice_payments: { id: business.id },
      })) {
        expect(names).toContain(name);
        const result = await call(name, args);
        if (name === "read_invoice")
          expect(result).toMatchObject({
            invoice: {
              supplier: { fields: { name: "Původní jméno" } },
              customer: { fields: { city: "Praha", dic: "" } },
            },
            tags: [{ name: "archivace" }],
          });
        if (name === "list_invoices" || name === "export_invoices")
          expect(result).toMatchObject({ total: 1, items: [{ id: business.id }] });
      }
      if (!initial) {
        expect(
          await call("correct_invoice_billing", {
            id: business.id,
            version: 1,
            requestId: randomUUID(),
            supplier: { name: "Opravené jméno" },
          })
        ).toMatchObject({ version: 2, number: original.number });
        expect(
          await call("update_invoice_tags", { ids: [business.id], add: [{ name: "archiv" }] })
        ).toMatchObject({ updated: 1 });
        expect(await call("list_invoice_tags")).toMatchObject({
          tags: expect.arrayContaining([expect.objectContaining({ name: "archiv" })]),
        });
        const changes = [{ id: business.id, number: "FB20250010", variableSymbol: "0000000010" }];
        const numbers = renumberPreview.parse(
          await call("preview_invoice_renumbering", { changes })
        );
        expect(numbers).toMatchObject({
          approval: expect.any(String),
          items: [
            { number: original.number, newNumber: changes[0].number, version: 2, excluded: null },
          ],
        });
        expect(
          await call("apply_invoice_renumbering", { changes, approval: numbers.approval })
        ).toEqual({ updated: 1 });
        const selection = {
          customerId: business.customer.id,
          from: "2025-01-02",
          to: "2025-01-02",
          fields: ["city"],
        };
        const customers = customerCorrectionPreview.parse(
          await call("preview_customer_corrections", selection)
        );
        expect(customers).toMatchObject({
          total: 1,
          items: [
            {
              id: business.id,
              version: 3,
              lockVersion: 0,
              changes: [{ field: "city", before: "Praha", after: business.customer.city }],
            },
          ],
        });
        expect(
          await call("apply_customer_corrections", {
            ...selection,
            customerVersion: customers.customerVersion,
            selected: [{ id: business.id, version: 3, lockVersion: 0 }],
          })
        ).toEqual({ updated: 1 });
        expect(await call("read_invoice", { id: business.id })).toMatchObject({
          invoice: {
            ...changes[0],
            version: 4,
            customer: { fields: { city: business.customer.city } },
          },
          tags: expect.arrayContaining([expect.objectContaining({ name: "archivace" })]),
        });
        expect(await call("read_invoice", { id: business.id, version: 1 })).toMatchObject({
          invoice: {
            number: original.number,
            variableSymbol: original.variableSymbol,
            customer: { fields: { city: "Praha" } },
          },
        });
      }
      return names;
    } finally {
      await client.close();
    }
  }
  const clients = new Map<string, string>();
  for (const [name, redirect_uri, token_endpoint_auth_method, ...otherRedirects] of callbacks) {
    const scope =
      name === "Codex" || name === "Grok Bot / Cursor"
        ? scopes.join(" ")
        : "directory:read directory:write invoice:send offline_access";
    const registration = await request.post(metadata.registration_endpoint, {
      headers,
      data: {
        client_name: name === "Grok Bot / Cursor" ? "Cursor" : name,
        ...(name === "Visual Studio Code"
          ? { application_type: "native", client_uri: "https://code.visualstudio.com" }
          : {}),
        redirect_uris: [redirect_uri, ...otherRedirects],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method,
        scope,
      },
    });
    expect(registration.status()).toBe(201);
    const { client_id, client_secret } = await registration.json();
    const state = randomUUID();
    const code_verifier = randomBytes(32).toString("base64url");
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
    await page.goto(metadata.authorization_endpoint + "?" + query);
    await expect(
      page.getByRole("heading", { name: "Připojit aplikaci " + name + "?" })
    ).toBeVisible();
    await expect(page.locator("details[open]")).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: "Odesílání" })).not.toBeChecked();
    if (name === "Codex") {
      const read = page.getByRole("checkbox", { name: "Čtení" });
      const background = page.getByRole("checkbox", { name: "Přístup na pozadí" });
      await expect(page.locator("summary")).toHaveCount(4);
      await expect(read).toHaveAttribute("aria-checked", "mixed");
      expect(await submittedScopes(page)).toEqual(["directory:read"]);
      await read.click();
      await expect(read).toBeChecked();
      expect(await submittedScopes(page)).toEqual([...readScopes].sort());
      await page.locator("summary").filter({ hasText: "Čtení" }).click();
      await page.getByRole("switch", { name: "Číst kontakty a ceník" }).click();
      await expect(read).toHaveAttribute("aria-checked", "mixed");
      await page.getByRole("button", { name: "Zapnout vše" }).click();
      await expect(page.getByText(/vystavovat faktury a odesílat e-maily/)).toBeVisible();
      expect(await submittedScopes(page)).toEqual([...scopes].sort());
      await page.getByRole("button", { name: "Vypnout vše" }).click();
      expect(await submittedScopes(page)).toEqual([]);
      await background.click();
      await expect(page.getByRole("button", { name: "Povolit přístup" })).toBeDisabled();
      await page.getByRole("button", { name: "Zapnout vše" }).click();
      await page.getByRole("button", { name: "Jen čtení" }).click();
      expect(await submittedScopes(page)).toEqual([...readScopes].sort());
      await background.click();
    }
    if (name === "Grok Bot / Cursor") {
      await page.getByRole("checkbox", { name: "Zápis" }).click();
      const missing = page.getByText(
        /Pro kontrolu importu chybí čtení faktur a exportů, úhrad, přehledu/
      );
      await expect(missing).toBeVisible();
      await page.getByRole("button", { name: "Doplnit čtení pro import" }).click();
      await expect(missing).toHaveCount(0);
      expect(await submittedScopes(page)).toEqual(
        [
          ...scopes.filter((s) => s.endsWith(":write")),
          "directory:read",
          "invoice:read",
          "invoice:payments:read",
          "dashboard:read",
        ].sort()
      );
      await page.getByRole("button", { name: "Zapnout vše" }).click();
    }
    if (name === "Claude") await page.getByRole("checkbox", { name: "Zápis" }).click();
    // Submit the real form but stop at the redirect. Never send test codes to external sites.
    const form = await page.getByRole("button", { name: "Povolit přístup" }).evaluate((button) => {
      if (!(button instanceof HTMLButtonElement) || !button.form)
        throw new Error("Missing consent form");
      const values = new FormData(button.form, button);
      const fields = new URLSearchParams();
      values.forEach((value, key) => fields.append(key, String(value)));
      return fields.toString();
    });
    const consent = await page.request.post(page.url(), {
      headers: {
        origin: baseURL!,
        accept: "text/html",
        "content-type": "application/x-www-form-urlencoded",
      },
      data: form,
      maxRedirects: 0,
    });
    expect(consent.status()).toBe(303);
    const callback = new URL(consent.headers().location);
    expect(callback.origin + callback.pathname).toBe(redirect_uri);
    const result = callback.searchParams;
    expect(result.get("state")).toBe(state);
    expect(result.get("iss")).toBe(metadata.issuer);
    const token = await request.post(metadata.token_endpoint, {
      headers,
      form: {
        client_id,
        ...(client_secret ? { client_secret } : {}),
        grant_type: "authorization_code",
        code: result.get("code")!,
        resource,
        redirect_uri,
        code_verifier,
      },
    });
    expect(token.status()).toBe(200);
    const body = await token.json();
    if (name === "Grok Bot / Cursor") {
      const before = await checkMigration(body.access_token, true);
      expect(before).toHaveLength(51);
      const renewed = await refresh(client_id, body.refresh_token);
      expect(renewed.status()).toBe(200);
      const rotated = await renewed.json();
      expect(rotated.scope).toBe(body.scope);
      expect(await checkMigration(rotated.access_token, false)).toEqual(before);
      clients.set(name, rotated.access_token);
      continue;
    }
    if (name === "Codex") {
      expect(body.scope.split(" ")).toEqual([...readScopes, "offline_access"]);
      const renewed = await refresh(client_id, body.refresh_token);
      expect(renewed.status()).toBe(200);
      const rotated = await renewed.json();
      expect(rotated.scope).toBe(body.scope);
      expect(rotated.refresh_token).toBeTruthy();
      expect(rotated.refresh_token).not.toBe(body.refresh_token);
      codexRefresh = [client_id, rotated.refresh_token];
      clients.set(name, rotated.access_token);
      continue;
    }
    expect(body.scope).toBe(
      name === "Claude" ? "directory:read directory:write" : "directory:read"
    );
    expect(body.refresh_token).toBeUndefined();
    clients.set(name, body.access_token);
  }
  const tools = (access: string) =>
    request.post(resource, {
      headers: {
        ...headers,
        authorization: "Bearer " + access,
        accept: "application/json, text/event-stream",
      },
      data: { jsonrpc: "2.0", method: "tools/list", id: 1 },
    });
  await page.goto(business.path + "/faktury/" + business.id);
  await expect(page.getByText(/Import z archivace · ID 12345/)).toBeVisible();
  await expect(page.getByText("Faktura importována")).toBeVisible();
  await page.goto(business.path + "/nastaveni/propojene-aplikace");
  const grants = page.getByRole("listitem").filter({ hasText: "MCP" });
  await expect(grants).toHaveCount(callbacks.length);
  await grants
    .filter({ hasText: "Codex" })
    .getByRole("button", { name: "Odebrat přístup" })
    .click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Odebrat přístup" }).click();
  await expect(grants).toHaveCount(callbacks.length - 1);
  if (!codexRefresh) throw new Error("Missing Codex refresh token");
  expect((await refresh(...codexRefresh)).status()).toBe(400);
  for (const [name, access] of clients) {
    const res = await tools(access);
    expect(res.status()).toBe(name === "Codex" ? 401 : 200);
    if (res.status() === 200) {
      const body = await res.text();
      expect(body).toContain('"name":"list_customers"');
      expect(body.includes('"name":"create_customer"')).toBe(
        name === "Claude" || name === "Grok Bot / Cursor"
      );
      expect(body.includes('"name":"send_invoice_email"')).toBe(name === "Grok Bot / Cursor");
    }
  }
});

test("select all grants only the requested operations available to an accountant", async ({
  page,
  request,
  baseURL,
}) => {
  const invitee = randomUUID() + "@example.test";
  await page.goto("/registrace");
  await register(page, "Vlastník", randomUUID() + "@example.test");
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page.getByLabel("Obec")).toBeVisible();
  const business = await currentProfile(page);
  await page.goto(business.path + "/nastaveni/tym");
  await page.getByText("Pozvat uživatele", { exact: true }).click();
  await page.getByLabel("E-mail").fill(invitee);
  await page.getByRole("combobox", { name: "Role v profilu" }).selectOption("accountant");
  await page.getByRole("button", { name: "Odeslat pozvánku" }).click();
  const invite = await page.getByLabel("Odkaz na pozvánku").inputValue();
  await page.context().clearCookies();
  await page.goto(invite);
  await page.getByRole("link", { name: "Vytvořit účet" }).click();
  await register(page, "Účetní", invitee);
  await page.getByRole("button", { name: "Přijmout pozvánku" }).click();
  await expect(page).toHaveURL(business.path + "/nastaveni/tym");

  const redirect_uri = "http://127.0.0.1:51312/callback";
  const scope = "directory:read directory:write invoice:locks:write invoice:send";
  const registration = await request.post("/api/auth/oauth2/register", {
    headers: { "x-test-client": "127.0.0.90" },
    data: { redirect_uris: [redirect_uri], scope, token_endpoint_auth_method: "none" },
  });
  expect(registration.status()).toBe(201);
  const { client_id } = await registration.json();
  const query = new URLSearchParams({
    client_id,
    redirect_uri,
    scope,
    resource: baseURL + "/mcp",
    response_type: "code",
    state: randomUUID(),
    code_challenge_method: "S256",
    code_challenge: randomBytes(32).toString("base64url"),
  });
  await page.goto("/api/auth/oauth2/authorize?" + query);
  await page.getByRole("button", { name: "Zapnout vše" }).click();
  await expect(page.getByRole("checkbox", { name: "Odesílání" })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "Přístup na pozadí" })).toHaveCount(0);
  await page.locator("summary").filter({ hasText: "Zápis" }).press("Enter");
  await expect(page.getByRole("switch", { name: /archivovat kontakty/ })).toBeDisabled();
  await expect(page.getByRole("switch", { name: /Zamykat a odemykat/ })).toBeChecked();
  expect(await submittedScopes(page)).toEqual(["directory:read", "invoice:locks:write"]);
});
