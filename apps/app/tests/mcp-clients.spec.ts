import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { billingProfile } from "@cinkbot/core/supplier";
import { bulkPreview } from "@cinkbot/core/accounting";
import { renumberPreview } from "@cinkbot/core/invoice";
import { customerCorrectionPreview } from "@cinkbot/core/customer-corrections";
import { connectionAccess } from "../src/lib/integration-permissions.ts";
import { mcpGuidance } from "../src/lib/server/mcp-instructions.ts";
import { prepareInvoiceProfile, recurringInput } from "./invoice-profile.ts";
import { register } from "./auth.ts";
import { currentProfile } from "./profile.ts";
import { expectToolPermissions, expectToolSchemas, type Contract } from "./tool-contracts.ts";

const headers = { "x-test-client": "127.0.0.88" };
test.use({ extraHTTPHeaders: headers });

test("connection summaries distinguish role restrictions from permissions switched off", () => {
  const scopes = ["invoice:read", "supplier:read", "supplier:write", "offline_access"];
  const activeScopes = ["invoice:read", "offline_access"];
  const grant = { scopes, activeScopes, disabled: false };
  const reduced = connectionAccess(grant, activeScopes);
  expect(reduced.sections).toEqual([{ id: "read", title: "Čtení", scopes: ["invoice:read"] }]);
  expect(reduced.needsReconnect).toBe(true);
  expect(new Set(reduced.restricted)).toEqual(new Set(["supplier:read", "supplier:write"]));
  expect(reduced.editable).toEqual(["invoice:read"]);
  const edited = connectionAccess(grant, scopes);
  expect(edited.sections.map((section) => section.id)).toEqual(["read", "background"]);
  expect(edited.needsReconnect).toBe(false);
  expect(edited.restricted).toEqual([]);
  expect(new Set(edited.editable)).toEqual(
    new Set(["invoice:read", "supplier:read", "supplier:write"])
  );
  const blocked = connectionAccess({ scopes, activeScopes: [], disabled: true }, scopes);
  expect(blocked.sections).toEqual([]);
  expect(blocked.editable).toEqual([]);
  expect(blocked.needsReconnect).toBe(false);
});

test("MCP guidance distinguishes missing import reads from steps the caller can take", () => {
  const writer = mcpGuidance(["invoice:write", "invoice:payments:read"]);
  expect(writer.missing).toEqual(["invoice:read", "dashboard:read"]);
  expect(writer.instructions).toContain("Use import_invoice for historical invoices.");
  expect(writer.instructions).toContain(
    "Import verification cannot use invoice:read (preview_invoice_import"
  );
  expect(writer.instructions).not.toContain("list_invoice_payments");
  expect(writer.instructions).not.toContain("search_workspace");

  // A grant can lack the secondary permission required by its only operation.
  const blocked = mcpGuidance(["supplier:write"]);
  expect(blocked.instructions).toContain("No tools are available");
  expect(blocked.instructions).toContain("Moje propojení");
  expect(blocked.instructions).not.toContain("update_billing_profile");
});

function submittedScopes(page: Page) {
  return page
    .locator("form")
    .evaluate((form: HTMLFormElement) => new FormData(form).getAll("scope").map(String).sort());
}

async function submitConsent(page: Page, redirect_uri: string, state: string) {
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
      origin: new URL(page.url()).origin,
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
  return result;
}

function requestCatalog(request: APIRequestContext, resource: string, access: string) {
  return request.post(resource, {
    headers: {
      ...headers,
      authorization: "Bearer " + access,
      accept: "application/json, text/event-stream",
    },
    data: { jsonrpc: "2.0", method: "tools/list", id: 1 },
  });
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
  let grokRefresh: [string, string] | undefined;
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
  // Compare exact catalogs, including tools with multiple required scopes. A count
  // alone misses an operation disappearing when another is added at the same time.
  const schema = await request.get("/api/v1/openapi.json");
  expect(schema.ok()).toBe(true);
  const { paths }: { paths: Record<string, Record<string, Contract>> } = await schema.json();
  const operations = Object.values(paths).flatMap((methods) => Object.values(methods));
  // Remote MCP exposes two additional file representations of JSON reads.
  const fileTools = ["download_invoice_export", "download_invoice_pdf"];
  const namesFor = (allowed: string[], remote = true) =>
    operations
      .filter((op) => op["x-required-scopes"].every((scope) => allowed.includes(scope)))
      .map((op) => op.operationId)
      .concat(remote && allowed.includes("invoice:read") ? fileTools : [])
      .sort();
  const fullCatalog = namesFor(scopes);
  const webCatalog = namesFor(scopes, false);
  expect(new Set(fullCatalog).size).toBe(operations.length + fileTools.length);
  expectToolPermissions(operations);
  await expect
    .poll(() => page.evaluate(() => [...window.testTools.keys()].sort()))
    .toEqual(webCatalog);
  const webTools = await page.evaluate(() =>
    [...window.testTools.values()].map(({ name, naturalLanguageProperties }) => ({
      name,
      ...naturalLanguageProperties,
    }))
  );
  expectToolSchemas(operations, "webmcp", business.organizationId, webTools);
  const original = {
    id: business.id,
    requestId: randomUUID(),
    externalId: "12345",
    source: "archivace",
    number: "FB20250001",
    expectedGrossHalere: 14958,
    variableSymbol: "0000000123",
    tags: [{ name: "archivace", color: "#cc00aa" }],
    invoice: {
      ...business.invoice,
      items: [
        ...business.invoice.items,
        {
          ...business.invoice.items[0],
          id: randomUUID(),
          name: "Zaokrouhlení",
          quantity: "1",
          priceHalere: -44,
        },
      ],
      issueDate: "2025-01-02",
      dueDate: "2025-01-16",
      supplier: {
        ...business.invoice.supplier,
        fields: {
          ...business.invoice.supplier.fields,
          name: "Původní jméno",
          bankAccount: "111222/0800",
        },
      },
      customer: {
        ...business.invoice.customer,
        fields: { ...business.invoice.customer!.fields, city: "Praha", dic: "SKUPINOVE_DPH" },
      },
    },
  };
  const transport = (access: string) =>
    new StreamableHTTPClientTransport(new URL(resource), {
      authProvider: { token: async () => access },
    });
  const toolNames = async (client: Client) =>
    (await client.listTools()).tools.map((t) => t.name).sort();
  async function checkCatalog(access: string, migration?: "start" | "resume") {
    const client = new Client({ name: "migration", version: "1.0" });
    try {
      await client.connect(transport(access));
      const { tools } = await client.listTools();
      const names = tools.map((tool) => tool.name).sort();
      const instructions = client.getInstructions() ?? "";
      // These clients have full, read-only or directory access. None need
      // unavailable import tools explained during initialization.
      expect(instructions).not.toContain("Moje propojení");
      for (const name of [
        "search_workspace",
        "list_invoice_summaries",
        "prepare_invoice",
        "preview_invoice_import",
        "import_invoice",
      ])
        expect(instructions.includes(name), name).toBe(names.includes(name));
      if (!names.includes("search_workspace")) expect(instructions).toContain("list_customers");
      if (migration === "start")
        expectToolSchemas(operations, "mcp", business.organizationId, tools);
      if (!migration) return names;
      const call = async (name: string, args: Record<string, unknown> = {}) => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, name + " failed").toBeFalsy();
        return result.structuredContent;
      };
      if (migration === "start") {
        expect(await call("preview_invoice_import", original)).toMatchObject({
          number: original.number,
          symbol: original.variableSymbol,
          totals: { grossHalere: original.expectedGrossHalere },
          invoice: { supplier: { fields: { bankAccount: "111222/0800" } } },
        });
        expect(await call("list_invoices")).toMatchObject({ total: 0 });
      }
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
              supplier: { fields: { name: "Původní jméno", bankAccount: "111222/0800" } },
              customer: { fields: { city: "Praha", dic: "" } },
            },
            tags: [{ name: "archivace" }],
          });
        if (name === "list_invoices")
          expect(result).toMatchObject({
            issuedSummary: {
              count: 1,
              paymentCount: 0,
              refundCount: 0,
              grossHalere: "14958",
              paidHalere: "0",
              outstandingHalere: "14958",
            },
          });
        if (name === "export_invoices")
          expect(result).toMatchObject({
            items: [{ supplier: { fields: { bankAccount: "111222/0800" } } }],
          });
        if (name === "list_invoices" || name === "export_invoices")
          expect(result).toMatchObject({ total: 1, items: [{ id: business.id }] });
      }
      expect(await call("lookup_supplier_in_ares", { ico: "00123456" })).toMatchObject({
        status: "found",
        name: "Zkušební dílna",
        city: "Brno",
      });
      const hit = await call("search_workspace", { search: original.number, limit: 1 });
      expect(hit).toEqual({
        items: [
          {
            id: business.id,
            view: "invoices",
            name: "Faktura " + original.number,
            detail: business.customer.name,
            number: original.number,
          },
        ],
      });
      const copy = await call("prepare_invoice_copy", { id: business.id });
      expect(copy).toMatchObject({
        warnings: ["negative_lines"],
        draft: {
          supplier: { fields: { bankAccount: business.bankAccount } },
          customer: { fields: { city: business.customer.city } },
          items: [{ priceHalere: 10001 }, { priceHalere: -44 }],
        },
      });
      const recurring = recurringInput(business);
      expect(await call("preview_recurring_invoice", recurring)).toMatchObject({
        issuesOnSave: true,
        invoice: { items: [{ name: "Servis " + business.invoice.issueDate.slice(0, 4) }] },
        totals: { grossHalere: 15002 },
      });
      expect(await call("list_recurring_invoices")).toMatchObject({ total: 0 });
      expect(
        await call("preview_accounting_export", { from: "2025-01-01", to: "2025-12-31" })
      ).toMatchObject({
        total: 1,
        grossHalere: "14958",
        comparison: null,
      });
      const rawProfile = await call("read_billing_profile");
      const profile = billingProfile.parse(rawProfile);
      expect(rawProfile).not.toHaveProperty("bankAccount");
      if (migration === "start") {
        expect(
          await call("update_billing_profile", {
            version: profile.version,
            changes: { name: "Nový dodavatel", city: "Kolín" },
          })
        ).toMatchObject({ name: "Nový dodavatel", city: "Kolín" });
      } else {
        expect(profile).toMatchObject({ name: "Nový dodavatel", city: "Kolín" });
        expect(
          await call("correct_invoice_billing", {
            id: business.id,
            version: 1,
            requestId: randomUUID(),
            supplier: { name: "Opravené jméno" },
          })
        ).toMatchObject({ version: 2, number: original.number });
        const previous = { name: "import", color: "#ac6543" };
        const tag = { name: "archiv", color: "#135790" };
        expect(await call("save_invoice_tag", { tag: previous })).toEqual(previous);
        expect(
          await call("update_invoice_tags", { ids: [business.id], add: [{ name: previous.name }] })
        ).toMatchObject({ updated: 1 });
        expect(await call("save_invoice_tag", { previous, tag })).toEqual(tag);
        const used = await client.callTool({ name: "delete_invoice_tag", arguments: { tag } });
        expect(used.isError).toBe(true);
        expect(await call("save_invoice_tag", { tag: previous })).toEqual(previous);
        expect(await call("list_invoice_tags")).toMatchObject({
          tags: expect.arrayContaining([tag, previous]),
          unused: [previous.name],
        });
        expect(await call("delete_invoice_tag", { tag: previous })).toEqual({ deleted: true });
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
        const filter = { from: "2025-01-01", tag: "archiv", fields: ["city"] };
        const preview = bulkPreview.parse(
          await call("preview_bulk_supplier_corrections", { ...filter, offset: 0 })
        );
        expect(preview).toMatchObject({
          invoices: 1,
          supplierVersion: profile.version,
          items: [
            {
              id: business.id,
              version: 4,
              excluded: null,
              changes: [{ field: "city", before: "Plzeň", after: "Kolín" }],
            },
          ],
        });
        expect(
          await call("apply_bulk_supplier_corrections", {
            ...filter,
            supplierVersion: preview.supplierVersion,
            selected: [{ id: business.id, version: 4, lockVersion: 0 }],
          })
        ).toEqual({ updated: 1 });
        expect(await call("read_invoice", { id: business.id })).toMatchObject({
          invoice: { version: 5, supplier: { fields: { city: "Kolín", name: "Opravené jméno" } } },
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
      await page.getByRole("button", { name: "Import dat" }).click();
      expect(await submittedScopes(page)).toEqual([
        "dashboard:read",
        "directory:read",
        "directory:write",
        "invoice:payments:read",
        "invoice:payments:write",
        "invoice:read",
        "invoice:write",
      ]);
      await page.getByRole("button", { name: "Zapnout vše" }).click();
      await page.getByRole("button", { name: "Jen čtení" }).click();
      expect(await submittedScopes(page)).toEqual([...readScopes].sort());
      await background.click();
    }
    if (name === "Grok Bot / Cursor") {
      await page.getByRole("checkbox", { name: "Zápis" }).click();
      await expect(page.getByRole("button", { name: "Povolit přístup" })).toBeDisabled();
      await page.getByRole("button", { name: "Povolit čtení profilu" }).click();
      await expect(page.getByText(/měnit dodavatele pro nové faktury/)).toBeVisible();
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
          "supplier:read",
        ].sort()
      );
      await page.getByRole("button", { name: "Zapnout vše" }).click();
    }
    if (name === "Claude") await page.getByRole("checkbox", { name: "Zápis" }).click();
    const result = await submitConsent(page, redirect_uri, state);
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
      const before = await checkCatalog(body.access_token, "start");
      expect(before).toEqual(fullCatalog);
      expect(before).toEqual(
        expect.arrayContaining([
          "read_billing_profile",
          "update_billing_profile",
          "preview_bulk_supplier_corrections",
          "apply_bulk_supplier_corrections",
        ])
      );
      const renewed = await refresh(client_id, body.refresh_token);
      expect(renewed.status()).toBe(200);
      const rotated = await renewed.json();
      expect(rotated.scope).toBe(body.scope);
      expect(await checkCatalog(rotated.access_token, "resume")).toEqual(before);
      grokRefresh = [client_id, rotated.refresh_token];
      clients.set(name, rotated.access_token);
      continue;
    }
    if (name === "Codex") {
      expect(body.scope.split(" ")).toEqual([...readScopes, "offline_access"]);
      const before = await checkCatalog(body.access_token);
      expect(before).toEqual(namesFor(readScopes));
      const renewed = await refresh(client_id, body.refresh_token);
      expect(renewed.status()).toBe(200);
      const rotated = await renewed.json();
      expect(rotated.scope).toBe(body.scope);
      expect(await checkCatalog(rotated.access_token)).toEqual(before);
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
  await page.goto(business.path + "/faktury/" + business.id);
  // MCP binds the profile automatically. Even after MCP discovery the browser
  // must still supply the displayed profile in every tool call.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          [...window.testTools.values()].filter((tool) =>
            tool.naturalLanguageProperties.inputSchema.required.includes("organizationId")
          ).length
      )
    )
    .toBe(webCatalog.length);
  await expect(page.getByText(/Import z archivace · ID 12345/)).toBeVisible();
  await expect(page.getByText("Faktura importována")).toBeVisible();
  await page.goto(business.path + "/nastaveni/propojene-aplikace");
  const grants = page.getByRole("listitem").filter({ hasText: "MCP" });
  await expect(grants).toHaveCount(callbacks.length);
  const full = grants.filter({ hasText: "Grok Bot / Cursor" });
  const codex = grants.filter({ hasText: "Codex" });
  for (const name of ["Čtení", "Zápis", "Odesílání", "Na pozadí"])
    await expect(full.getByText(name, { exact: true })).toBeVisible();
  await expect(codex).not.toContainText("Zápis");
  await expect(codex).toContainText("Připojeno");
  await expect(full).toContainText("Poslední použití");
  await expect(full).not.toContainText("Měnit údaje dodavatele");
  const info = full.getByRole("button", { name: /Upravit oprávnění.*#[A-Z0-9]{6}/ });
  await page.setViewportSize({ width: 320, height: 550 });
  await info.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Měnit údaje dodavatele");
  await expect(dialog).toContainText("Obnovovat přístup");
  await expect(dialog).not.toContainText("Pro kontrolu importu chybí");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(
    await dialog.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight
    )
  ).toBeTruthy();
  await page.keyboard.press("Escape");
  await expect(info).toBeFocused();
  await codex.getByRole("button", { name: /Upravit oprávnění/ }).click();
  await expect(dialog).toContainText("Číst fakturační profil");
  await expect(dialog).not.toContainText("Měnit údaje dodavatele");
  const save = dialog.getByRole("button", { name: "Uložit změny" });
  await expect(dialog.getByRole("checkbox", { name: "Zápis" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Import dat" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Vypnout vše" }).click();
  await expect(save).toBeDisabled();
  await dialog.getByRole("button", { name: "Zapnout vše" }).click();
  await expect(save).toBeDisabled();
  await dialog.getByRole("button", { name: "Zavřít" }).click();
  await expect(dialog).toBeHidden();
  const readOnly = await (await requestCatalog(request, resource, clients.get("Codex")!)).text();
  expect(readOnly).toContain('"name":"read_billing_profile"');
  expect(readOnly).toContain('"name":"preview_bulk_supplier_corrections"');
  expect(readOnly).not.toContain('"name":"update_billing_profile"');
  expect(readOnly).not.toContain('"name":"apply_bulk_supplier_corrections"');

  // Keep the same MCP session and bearer open across both changes. A client
  // with a cached tool definition must also lose access to the actual call.
  if (!grokRefresh) throw new Error("Missing Grok refresh token");
  const live = new Client({ name: "connected", version: "1.0" });
  try {
    await live.connect(transport(clients.get("Grok Bot / Cursor")!));
    expect(await toolNames(live)).toEqual(fullCatalog);
    await page.setViewportSize({ width: 1280, height: 840 });
    await info.click();
    await expect(save).toBeDisabled();
    await dialog.getByRole("button", { name: "Jen čtení" }).click();
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/obnovte seznam nástrojů/)).toBeVisible();
    await expect(full).not.toContainText("Zápis");
    await expect(full).not.toContainText("Omezeno rolí");
    await expect(full.getByText("Na pozadí", { exact: true })).toBeVisible();
    expect(await toolNames(live)).toEqual(namesFor(readScopes));
    expect(
      await live.callTool({
        name: "delete_invoice_draft",
        arguments: { id: randomUUID(), version: 1 },
      })
    ).toMatchObject({
      isError: true,
      structuredContent: {
        error: { code: "access_denied", message: expect.not.stringContaining("[access_denied]") },
      },
      content: [{ type: "text", text: expect.stringMatching(/^\[access_denied\] .+/) }],
    });
    expect(await checkCatalog(clients.get("Claude")!)).toEqual(
      namesFor(["directory:read", "directory:write"])
    );

    const refreshed = await refresh(...grokRefresh);
    expect(refreshed.status()).toBe(200);
    const { access_token } = await refreshed.json();
    expect(await checkCatalog(access_token)).toEqual(namesFor(readScopes));
    await info.click();
    await expect(dialog.getByRole("checkbox", { name: "Zápis" })).not.toBeChecked();
    await dialog.getByRole("button", { name: "Zapnout vše" }).click();
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(full.getByText("Zápis", { exact: true })).toBeVisible();
    expect(await toolNames(live)).toEqual(fullCatalog);
    expect(await checkCatalog(access_token)).toEqual(fullCatalog);
  } finally {
    await live.close();
  }
  await grants
    .filter({ hasText: "Codex" })
    .getByRole("button", { name: "Odebrat přístup" })
    .click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Odebrat přístup" }).click();
  await expect(grants).toHaveCount(callbacks.length - 1);
  if (!codexRefresh) throw new Error("Missing Codex refresh token");
  expect((await refresh(...codexRefresh)).status()).toBe(400);
  for (const [name, access] of clients) {
    const res = await requestCatalog(request, resource, access);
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

test("accountant consent and refresh respect a change of role", async ({
  page,
  browser,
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
  const ownerSession = await page.context().storageState();
  await page.context().clearCookies();
  await page.goto(invite);
  await page.getByRole("link", { name: "Vytvořit účet" }).click();
  await register(page, "Účetní", invitee);
  await page.getByRole("button", { name: "Přijmout pozvánku" }).click();
  await expect(page).toHaveURL(business.path + "/nastaveni/tym");

  const redirect_uri = "http://127.0.0.1:51312/callback";
  const scope = "directory:read directory:write invoice:locks:write invoice:send";
  const resource = baseURL + "/mcp";
  const code_verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(code_verifier).digest("base64url");
  const registration = await request.post("/api/auth/oauth2/register", {
    headers: { "x-test-client": "127.0.0.90" },
    data: {
      redirect_uris: [redirect_uri],
      scope: scope + " offline_access",
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
    },
  });
  expect(registration.status()).toBe(201);
  const { client_id } = await registration.json();
  const query = new URLSearchParams({
    client_id,
    redirect_uri,
    scope,
    resource,
    response_type: "code",
    state: randomUUID(),
    code_challenge_method: "S256",
    code_challenge: challenge,
  });
  await page.goto("/api/auth/oauth2/authorize?" + query);
  await page.getByRole("button", { name: "Zapnout vše" }).click();
  await expect(page.getByRole("checkbox", { name: "Odesílání" })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "Přístup na pozadí" })).toHaveCount(0);
  await page.locator("summary").filter({ hasText: "Zápis" }).press("Enter");
  await expect(page.getByRole("switch", { name: /archivovat kontakty/ })).toBeDisabled();
  await expect(page.getByRole("switch", { name: /Zamykat a odemykat/ })).toBeChecked();
  expect(await submittedScopes(page)).toEqual(["directory:read", "invoice:locks:write"]);
  // The same client can ask for background access on its next authorization.
  const state = randomUUID();
  query.set("scope", scope + " offline_access");
  query.set("state", state);
  await page.goto("/api/auth/oauth2/authorize?" + query);
  await page.getByRole("button", { name: "Zapnout vše" }).click();
  const result = await submitConsent(page, redirect_uri, state);
  const token = await request.post("/api/auth/oauth2/token", {
    headers,
    form: {
      grant_type: "authorization_code",
      code: result.get("code")!,
      client_id,
      resource,
      redirect_uri,
      code_verifier,
    },
  });
  expect(token.status()).toBe(200);
  const { access_token, refresh_token } = await token.json();
  expect(refresh_token).toBeTruthy();
  const catalog = async () => {
    const response = await requestCatalog(request, resource, access_token);
    expect(response.status()).toBe(200);
    return response.text();
  };
  expect(await catalog()).toContain('"name":"set_invoice_lock"');

  const owner = await browser.newPage({ storageState: ownerSession });
  try {
    await owner.goto(business.path + "/nastaveni/tym");
    const teammate = owner.getByRole("listitem").filter({ hasText: invitee });
    await teammate.getByRole("combobox").selectOption("clerk");
    await teammate.getByRole("button", { name: "Uložit" }).click();
    await expect(owner.getByRole("status")).toContainText("Role byla změněna");
  } finally {
    await owner.close();
  }

  // Existing access is narrowed immediately. Refreshing obsolete scopes needs new consent.
  const reduced = await catalog();
  expect(reduced).not.toContain('"name":"set_invoice_lock"');
  expect(reduced).toContain('"name":"list_customers"');
  expect(reduced).not.toContain('"name":"create_customer"');
  const renewal = await request.post("/api/auth/oauth2/token", {
    headers,
    form: { grant_type: "refresh_token", client_id, refresh_token, resource },
  });
  expect(renewal.status()).toBe(400);
  await page.goto(business.path + "/nastaveni/propojene-aplikace");
  const grant = page.getByRole("listitem").filter({ hasText: "MCP" });
  await expect(grant.getByText("Čtení", { exact: true })).toBeVisible();
  for (const name of ["Zápis", "Na pozadí"]) {
    await expect(grant.getByText(name, { exact: true })).toHaveCount(0);
  }
  await grant.getByRole("button", { name: /Upravit oprávnění/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox", { name: "Zápis" })).toHaveCount(0);
  await expect(dialog).toContainText("Omezeno vaší rolí");
  await expect(dialog).toContainText("Zamykat a odemykat vystavené doklady");
  await expect(dialog).toContainText("připojte ji znovu");
});
