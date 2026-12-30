import { randomUUID } from "node:crypto";
import SwaggerParser from "@apidevtools/swagger-parser";
import { customerRecord } from "@cinkbot/core/directory";
import { expect, test, type Page } from "@playwright/test";
import { register } from "./auth.ts";
import { currentProfile } from "./profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.4" } });

async function registerProfile(page: Page) {
  await page.goto("/registrace");
  await register(page, "Test připojení", `tools-${randomUUID()}@example.test`);
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page.getByRole("button", { name: "Hledat v aplikaci" })).toBeVisible();
}

test("the browser agent is bound to the displayed profile, and updates the same directory as the UI", async ({
  page,
}) => {
  // A browser refusing one schema must still keep both earlier and later tools.
  await installToolManager(page, "lookup_customer_in_ares");
  await registerProfile(page);
  const nav = page.getByRole("navigation", { name: "Hlavní navigace" });
  await nav.getByRole("link", { name: "Kontakty" }).click();
  await expect(page.getByRole("heading", { name: "Kontakty" })).toBeVisible();
  await expectTools(page, true);
  expect(await page.evaluate(() => window.testTools.has("lookup_customer_in_ares"))).toBe(false);
  expect(
    await page.evaluate(async () => {
      try {
        const tool = window.testTools.get("list_customers")!;
        const organizationId =
          tool.naturalLanguageProperties.inputSchema.properties.organizationId.const;
        await tool.execute({ organizationId, limit: 0 });
      } catch (cause) {
        return (cause as { issues: unknown }).issues;
      }
    })
  ).toEqual([{ field: "limit", code: "too_small" }]);
  const { id: business, path } = await currentProfile(page);
  const name = "Brusírna Říčany";
  await expect(page.getByText("Zatím tu nejsou žádné kontakty")).toBeVisible();
  const customer = customerRecord.parse(
    await invoke(page, "create_customer", { name, note: "Neexportovat", ico: "87654321" })
  );
  expect(customer).toMatchObject({ name, version: 1 });
  const detail = path + "/kontakty/" + customer.id;
  const link = page.getByRole("link", { name, exact: true });
  await expect(link).toHaveAttribute("href", detail);
  expect(await invoke(page, "list_customers", { search: "ricany" })).toMatchObject({ total: 1 });
  expect(await invoke(page, "create_customer", { name, ico: "87654321" })).toEqual({
    code: "duplicate",
  });
  expect(await invoke(page, "create_customer", { name: "" })).toEqual({ code: "invalid_input" });
  const customers = await page.request.get("/directory.csv?view=customers&business=" + business);
  expect(customers.status()).toBe(200);
  expect(customers.headers()["content-disposition"]).toBe(
    'attachment; filename="cinkbot-kontakty.csv"'
  );
  expect(await customers.text()).toContain(name);
  expect(await customers.text()).not.toContain("Neexportovat");
  await page.getByRole("button", { name: "Export kontaktů" }).click();
  const contacts = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Stáhnout CSV" }).click();
  expect((await contacts).suggestedFilename()).toBe("cinkbot-kontakty.csv");
  await nav.getByRole("link", { name: "Ceník" }).click();
  await expect(page.getByRole("heading", { name: "Ceník" })).toBeVisible();
  expect(
    await invoke(page, "create_catalog_item", { name: "=test", priceHalere: 70050, unit: "osoba" })
  ).toMatchObject({ priceHalere: 70050 });
  await page.getByRole("button", { name: "Export ceníku" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Stáhnout pro Excel" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("cinkbot-cenik.csv");
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  expect(text.startsWith("\uFEFF")).toBe(true);
  expect(text).toContain(`"'=test";"";"osoba";"700,50"`);
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Hledat v aplikaci" }).getByRole("searchbox");
  await search.fill("ricany");
  const hit = page.getByRole("link", { name: /Brusírna Říčany/ });
  await expect(hit).toHaveAttribute("href", detail);
  await search.press("ArrowDown");
  await expect(hit).toBeFocused();
  await hit.press("Enter");
  await expect(page).toHaveURL(detail);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Upravit", exact: true }).click();
  await expect(page.getByLabel("Jméno nebo název firmy")).toHaveValue(name);
  await page.getByRole("button", { name: "Zrušit" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page).toHaveURL(detail);
  await page.getByRole("button", { name: /Přepnout fakturační profil/ }).click();
  await page.getByRole("link", { name: "Přidat profil" }).click();
  await expect.poll(() => page.evaluate(() => window.testTools.size)).toBe(0);
  await page.getByLabel("Jméno nebo název firmy").fill("Druhý profil");
  await page.getByRole("button", { name: "Vytvořit profil" }).click();
  await expect(page.getByRole("button", { name: /Druhý profil.*Přepnout/ })).toBeVisible();
  await expectTools(page, true);
  expect(await invoke(page, "list_customers")).toMatchObject({ total: 0 });
  expect(await invoke(page, "list_customers", { organizationId: business })).toEqual({
    code: "access_denied",
  });
  expect(await invoke(page, "read_dashboard")).toMatchObject({ customerCount: 0 });
  expect(await invoke(page, "read_dashboard", { organizationId: business })).toEqual({
    code: "access_denied",
  });
  expect(
    await invoke(page, "read_customer_billing", {
      organizationId: business,
      customerId: customer.id,
    })
  ).toEqual({ code: "access_denied" });
  expect(
    await invoke(page, "export_invoices", {
      organizationId: business,
      from: "2025-01-01",
      to: "2025-01-31",
    })
  ).toEqual({ code: "access_denied" });
  await nav.getByRole("link", { name: "Kontakty" }).click();
  await expect(page.getByRole("heading", { name: "Kontakty" })).toBeVisible();
  await expect(link).toHaveCount(0);
  await page.getByRole("button", { name: /Přepnout fakturační profil/ }).click();
  // Hold the response until the popover and its submit button have unmounted.
  const dismissed = Promise.withResolvers<void>();
  const switchAction = (url: URL) => url.searchParams.has("/switchBusiness");
  await page.route(
    switchAction,
    async (route) => {
      const response = await route.fetch();
      await dismissed.promise;
      await route.fulfill({ response });
    },
    { times: 1 }
  );
  try {
    await Promise.all([
      page.waitForRequest((request) => switchAction(new URL(request.url()))),
      page.getByRole("button", { name: "Test připojení Vlastník" }).click(),
    ]);
    await page.keyboard.press("Escape");
    await expect(page.getByText("Fakturační profily", { exact: true })).toHaveCount(0);
  } finally {
    dismissed.resolve();
  }
  await expect(link).toBeVisible();
  await expect(page).toHaveURL(path + "/kontakty");
  expect((await currentProfile(page)).id).toBe(business);
  await expectTools(page, true);
  await page.context().clearCookies();
  expect(await invoke(page, "list_customers")).toEqual({ code: "unauthorized" });
  await expect.poll(() => page.evaluate(() => window.testTools.size)).toBe(0);
});

test("connection addresses fit on a phone and stay selectable when clipboard permission is denied", async ({
  page,
  baseURL,
}) => {
  await registerProfile(page);
  await page.setViewportSize({ width: 320, height: 680 });
  const { path } = await currentProfile(page);
  const response = await page.goto(path + "/nastaveni/propojene-aplikace");
  // The connection list above the addresses should take up space in the first paint.
  expect(await response?.text()).toContain("Žádné propojené aplikace");
  await expect(page.getByText("Žádné propojené aplikace")).toBeVisible();
  const mcp = page.getByRole("region", { name: "Připojit aplikaci přes MCP" });
  await expect(mcp).toContainText("Streamable HTTP");
  await expect(mcp).toContainText("OAuth s automatickou registrací (DCR)");
  await expect(mcp).toContainText("API klíč nepotřebujete.");
  const address = mcp.getByLabel("Adresa MCP serveru");
  await expect(address).toHaveValue(baseURL + "/mcp");
  await page.evaluate(() => {
    let firstAttempt = true;
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async writeText(text: string) {
          if (firstAttempt || text.endsWith("/api/v1")) {
            firstAttempt = false;
            throw new DOMException("Permission denied", "NotAllowedError");
          }
          document.body.dataset.copied = text;
        },
      },
    });
  });
  const copy = mcp.getByRole("button", { name: "Kopírovat adresu MCP serveru" });
  await copy.click();
  await expect(mcp.getByText("Zkopírujte označený odkaz ručně.")).toBeVisible();
  await expect(address).toBeFocused();
  expect(
    await address.evaluate((input: HTMLInputElement) =>
      input.value.slice(input.selectionStart!, input.selectionEnd!)
    )
  ).toBe(baseURL + "/mcp");
  await copy.click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", baseURL + "/mcp");
  await page.getByRole("button", { name: "Kopírovat adresu REST API" }).click();
  await expect(page.getByText("Zkopírujte označený odkaz ručně.")).toBeVisible();
  const field = page.getByLabel("Adresa REST API");
  await expect(field).toBeFocused();
  expect(
    await field.evaluate((input: HTMLInputElement) =>
      input.value.slice(input.selectionStart!, input.selectionEnd!)
    )
  ).toBe(baseURL + "/api/v1");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("REST advertises dashboard, directory and invoice contracts, and rejects cookies without OAuth", async ({
  request,
}) => {
  const response = await request.get("/api/v1/openapi.json");
  expect(response.status()).toBe(200);
  const resource = await request.get("/.well-known/oauth-protected-resource/api/v1");
  expect((await resource.json()).scopes_supported).toEqual(
    expect.arrayContaining([
      "dashboard:read",
      "notifications:read",
      "supplier:read",
      "supplier:write",
      "invoice:send",
      "invoice:remind",
      "invoice:emails:read",
      "invoice:payments:read",
      "invoice:payments:write",
      "invoice:locks:write",
      "invoice:notes:read",
      "invoice:notes:write",
    ])
  );
  const api = await response.json();
  const validated = await SwaggerParser.validate(structuredClone(api), {
    resolve: { external: false },
  });
  expect(validated).toMatchObject({ openapi: "3.1.0", info: { title: "Cinkbot" } });
  const search = api.paths["/search"].get;
  expect(search).toMatchObject({
    operationId: "search_workspace",
    "x-required-scopes": ["directory:read", "invoice:read"],
  });
  expect(search.parameters).toContainEqual(
    expect.objectContaining({ name: "search", in: "query", required: true })
  );
  expect(api.paths["/invoices/{id}/copy"].get).toMatchObject({
    operationId: "prepare_invoice_copy",
    "x-required-scopes": ["invoice:write", "invoice:read", "directory:read"],
  });
  expect(api.paths["/invoices/{id}/credits/preview"].post).toMatchObject({
    operationId: "preview_credit_note",
    "x-required-scopes": ["invoice:credits:write", "invoice:read"],
  });
  expect(api.paths["/invoices/export/preview"].post).toMatchObject({
    operationId: "preview_accounting_export",
    "x-required-scopes": ["invoice:read"],
  });
  const recurringPreview = api.paths["/recurring-invoices/{id}/preview"].post;
  expect(recurringPreview).toMatchObject({
    operationId: "preview_recurring_invoice",
    "x-required-scopes": [
      "invoice:recurring:write",
      "invoice:read",
      "invoice:write",
      "directory:read",
    ],
  });
  expect(recurringPreview.responses["200"].content["application/pdf"]).toBeDefined();
  expect(api.paths["/billing-profile/ares"].post).toMatchObject({
    operationId: "lookup_supplier_in_ares",
    "x-required-scopes": ["supplier:read"],
  });
  const profile = api.paths["/billing-profile"];
  expect(profile.get).toMatchObject({
    operationId: "read_billing_profile",
    "x-required-scopes": ["supplier:read"],
  });
  expect(profile.patch).toMatchObject({
    operationId: "update_billing_profile",
    "x-required-scopes": ["supplier:write", "supplier:read"],
  });
  const patch = profile.patch.requestBody.content["application/json"].schema;
  expect(patch.required).toEqual(["version", "changes"]);
  expect(patch.properties.changes).toMatchObject({
    additionalProperties: false,
    properties: { ico: { type: "string" } },
  });
  expect(patch.properties.changes.properties).not.toHaveProperty("bankAccount");
  expect(api.paths["/invoices/supplier-corrections/preview"].post).toMatchObject({
    operationId: "preview_bulk_supplier_corrections",
    "x-required-scopes": ["supplier:read", "invoice:read"],
  });
  expect(api.paths["/invoices/supplier-corrections/apply"].post).toMatchObject({
    operationId: "apply_bulk_supplier_corrections",
    "x-required-scopes": ["invoice:corrections:write", "invoice:read", "supplier:read"],
  });
  const windowParams = ["period", "from", "to"].map((name) => ({
    name,
    in: "query",
    required: false,
    schema: { type: "string" },
  }));
  expect(api.paths["/notifications"].get).toMatchObject({
    operationId: "list_notifications",
    "x-required-scopes": ["notifications:read"],
  });
  expect(api.paths["/notifications/count"].get).toMatchObject({
    operationId: "count_notifications",
    "x-required-scopes": ["notifications:read"],
  });
  expect(api.paths["/billing-profile/vat-change/preview"].get).toMatchObject({
    operationId: "preview_vat_change",
    "x-required-scopes": ["supplier:read", "invoice:read"],
    parameters: [{ name: "vatStatus", in: "query", required: true }],
  });
  for (const [path, name] of [
    ["activity", "read_invoice_activity"],
    ["activity/rows", "read_invoice_activity_rows"],
  ]) {
    const read = api.paths["/invoices/" + path].get;
    expect(read).toMatchObject({
      operationId: name,
      "x-required-scopes": ["invoice:read", "invoice:payments:read"],
    });
    expect(read.parameters.slice(0, 3)).toMatchObject(windowParams);
  }
  const dashboard = api.paths["/dashboard"].get;
  expect(dashboard).toMatchObject({
    operationId: "read_dashboard",
    "x-required-scope": "dashboard:read",
    parameters: windowParams,
  });
  expect(dashboard).not.toHaveProperty("requestBody");
  expect(dashboard.responses["200"].content["application/json"].schema.properties).toMatchObject({
    today: { type: "string" },
    rows: { type: "array" },
    totals: { properties: { grossHalere: { type: "string" }, paidHalere: { type: "string" } } },
    draftCount: { type: "integer" },
    outstanding: { properties: { amountHalere: { type: "string" } } },
    recent: { type: "array" },
  });
  expect((await request.get("/api/v1/dashboard")).status()).toBe(401);
  const create = api.paths["/customers"].post;
  expect(create.operationId).toBe("create_customer");
  const schema = create.requestBody.content["application/json"].schema;
  expect(schema.required).toEqual(["name"]);
  expect(schema.properties).not.toHaveProperty("organizationId");
  expect(
    create.responses.default.content["application/json"].schema.properties.error
  ).toMatchObject({
    required: ["code", "message"],
    properties: { issues: { type: "array", items: { required: ["field", "code"] } } },
  });
  const recurring = api.paths["/recurring-invoices/{id}"];
  expect(recurring.get["x-required-scope"]).toBe("invoice:read");
  expect(recurring.put["x-required-scope"]).toBe("invoice:recurring:write");
  expect(recurring.patch.operationId).toBe("change_recurring_invoice");
  const credits = api.paths["/invoices/{id}/credits"].post;
  expect(credits.operationId).toBe("issue_credit_note");
  expect(credits["x-required-scope"]).toBe("invoice:credits:write");
  expect(credits.requestBody.content["application/json"].schema.required.sort()).toEqual([
    "issueDate",
    "lines",
    "paymentVersion",
    "reason",
    "requestId",
    "taxDate",
    "version",
  ]);
  const corrections = api.paths["/invoices/{id}/corrections"].post;
  expect(corrections.operationId).toBe("correct_invoice");
  expect(corrections["x-required-scope"]).toBe("invoice:corrections:write");
  const correction = corrections.requestBody.content["application/json"].schema;
  expect(correction.required.sort()).toEqual(["invoice", "requestId", "version"]);
  expect(correction.properties).not.toHaveProperty("id");
  expect(correction.properties).not.toHaveProperty("organizationId");
  expect(correction.properties.invoice.required).toContain("bankAccountOverride");
  const preview = api.paths["/invoices/{id}/corrections/preview"].post;
  expect(preview.operationId).toBe("preview_invoice_correction");
  expect(preview["x-required-scope"]).toBe("invoice:corrections:write");
  const changes = preview.requestBody.content["application/json"].schema;
  expect(changes.required.sort()).toEqual(["invoice", "version"]);
  expect(changes.properties).not.toHaveProperty("requestId");
  expect(changes.properties.invoice.required).toContain("bankAccountOverride");
  expect(preview.responses["200"].content["application/pdf"]).toBeDefined();
  expect(preview.responses["200"].content["application/json"]).toBeDefined();
  expect(api.paths["/invoices/{id}/preview"].post["x-required-scope"]).toBe("invoice:write");
  const previewSchema =
    api.paths["/invoices/{id}/preview"].post.responses["200"].content["application/json"].schema;
  expect(previewSchema.properties.blockers.items.required).toEqual(["field", "code"]);
  const importPreview = api.paths["/invoices/{id}/import/preview"].post;
  expect(importPreview.operationId).toBe("preview_invoice_import");
  expect(importPreview["x-required-scopes"].sort()).toEqual(["invoice:read", "invoice:write"]);
  expect(importPreview.requestBody.content["application/json"].schema.required).not.toContain(
    "requestId"
  );
  expect(importPreview.responses["200"].content["application/pdf"]).toBeDefined();
  expect(api.paths["/invoices/{id}/import"].post).toMatchObject({
    operationId: "import_invoice",
    "x-required-scope": "invoice:write",
  });
  expect(api.paths["/invoices/{id}/billing"].post).toMatchObject({
    operationId: "correct_invoice_billing",
    "x-required-scope": "invoice:corrections:write",
  });
  expect(api.paths["/invoices/renumber/preview"].post).toMatchObject({
    operationId: "preview_invoice_renumbering",
    "x-required-scopes": ["invoice:read"],
  });
  expect(api.paths["/invoices/renumber/apply"].post).toMatchObject({
    operationId: "apply_invoice_renumbering",
    "x-required-scopes": ["invoice:corrections:write", "invoice:read"],
  });
  expect(api.paths["/invoices/customer-corrections/preview"].post).toMatchObject({
    operationId: "preview_customer_corrections",
    "x-required-scopes": ["invoice:read", "directory:read"],
  });
  expect(api.paths["/invoices/customer-corrections/apply"].post).toMatchObject({
    operationId: "apply_customer_corrections",
    "x-required-scopes": ["invoice:corrections:write", "invoice:read", "directory:read"],
  });
  expect(api.paths["/invoice-tags"]).toMatchObject({
    get: { operationId: "list_invoice_tags", "x-required-scope": "invoice:read" },
    post: {
      operationId: "save_invoice_tag",
      "x-required-scopes": ["invoice:write", "invoice:read"],
    },
    patch: { operationId: "update_invoice_tags", "x-required-scope": "invoice:write" },
  });
  const tagSchema = api.paths["/invoice-tags"].post.requestBody.content["application/json"].schema;
  expect(tagSchema.required).toEqual(["tag"]);
  expect(tagSchema.properties.previous.required).toEqual(["name", "color"]);
  expect(tagSchema.properties).not.toHaveProperty("organizationId");
  expect(api.paths["/invoice-tags/delete"].post).toMatchObject({
    operationId: "delete_invoice_tag",
    "x-required-scopes": ["invoice:write", "invoice:read"],
  });
  const read = api.paths["/invoices/{id}"].get;
  expect(read.parameters).toContainEqual(
    expect.objectContaining({ name: "version", in: "query", required: false })
  );
  expect(read.responses["200"].content["application/pdf"]).toBeDefined();
  expect(
    read.responses["200"].content["application/json"].schema.properties.settlement
  ).toBeDefined();
  expect(api.paths["/invoices"].get.parameters).toContainEqual(
    expect.objectContaining({ name: "customerId", in: "query", required: false })
  );
  const summaries = api.paths["/invoices/summaries"].get;
  expect(summaries).toMatchObject({
    operationId: "list_invoice_summaries",
    "x-required-scope": "invoice:read",
  });
  expect(summaries.parameters).toEqual(api.paths["/invoices"].get.parameters);
  const fields =
    summaries.responses["200"].content["application/json"].schema.properties.items.items.properties;
  expect(fields).toHaveProperty("itemCount");
  expect(fields).not.toHaveProperty("bankAccount");
  expect(fields).not.toHaveProperty("supplier");
  expect(api.paths["/invoices/customer-rankings"].get).toMatchObject({
    operationId: "read_customer_rankings",
    "x-required-scopes": ["directory:read", "invoice:read"],
    parameters: [
      { name: "search", in: "query", required: false, schema: { type: "string" } },
      { name: "archived", in: "query", required: false, schema: { type: "boolean" } },
      ...windowParams,
    ],
  });
  const billing = api.paths["/invoices/customer-billing"].get;
  expect(billing).toMatchObject({
    operationId: "read_customer_billing",
    "x-required-scope": "invoice:read",
    parameters: [
      { name: "customerId", in: "query", required: true, schema: { format: "uuid" } },
      { name: "year", in: "query", required: false, schema: { type: "integer" } },
    ],
  });
  expect(billing.responses["200"].content["application/json"].schema.properties).toMatchObject({
    months: { type: "array" },
    issued: { properties: { grossHalere: { type: "string" } } },
    outstanding: { properties: { amountHalere: { type: "string" } } },
    paymentTiming: { type: "object" },
  });
  const accounting = api.paths["/invoices/export"].post;
  expect(accounting).toMatchObject({
    operationId: "export_invoices",
    "x-required-scope": "invoice:read",
    parameters: [{ name: "format", in: "query", required: false }],
  });
  expect(accounting.parameters[0].schema.enum.sort()).toEqual([
    "bundle",
    "csv",
    "excel",
    "isdoc",
    "pdf",
  ]);
  const selection = accounting.requestBody.content["application/json"].schema;
  expect(selection.required.sort()).toEqual(["from", "to"]);
  expect(selection.properties).not.toHaveProperty("organizationId");
  expect(selection.properties).toMatchObject({
    from: { type: "string" },
    to: { type: "string" },
    dateBy: { default: "issue" },
    status: { default: "issued" },
    snapshot: { type: "string" },
  });
  const exportFormats = accounting.responses["200"].content;
  expect(exportFormats["application/json"].schema.properties).toMatchObject({
    total: { type: "integer" },
    grossHalere: { type: "string" },
    snapshot: { type: "string" },
    items: { type: "array" },
  });
  for (const type of ["text/csv", "application/zip"]) {
    expect(exportFormats[type].schema).toMatchObject({ type: "string", format: "binary" });
  }
  expect((await request.post("/api/v1/invoices/export?format=csv", { data: {} })).status()).toBe(
    401
  );
  const lock = api.paths["/invoices/{id}/lock"].put;
  expect(lock).toMatchObject({
    operationId: "set_invoice_lock",
    "x-required-scope": "invoice:locks:write",
  });
  expect(lock.requestBody.content["application/json"].schema.required.sort()).toEqual([
    "lockVersion",
    "locked",
    "requestId",
    "version",
  ]);
  const notes = api.paths["/invoices/{id}/notes"];
  expect(notes.get).toMatchObject({
    operationId: "list_invoice_notes",
    "x-required-scope": "invoice:notes:read",
  });
  expect(notes.put).toMatchObject({
    operationId: "save_invoice_note",
    "x-required-scope": "invoice:notes:write",
  });
  expect(notes.put.requestBody.content["application/json"].schema.required.sort()).toEqual([
    "noteId",
    "text",
    "version",
  ]);
  const payments = api.paths["/invoices/{id}/payments"];
  const reverse = api.paths["/invoices/{id}/payments/reverse"].post;
  expect(payments.get).toMatchObject({
    operationId: "list_invoice_payments",
    "x-required-scope": "invoice:payments:read",
  });
  expect(payments.post).toMatchObject({
    operationId: "record_invoice_payment",
    "x-required-scope": "invoice:payments:write",
  });
  expect(reverse).toMatchObject({
    operationId: "reverse_invoice_payment",
    "x-required-scope": "invoice:payments:write",
  });
  const recordInput = payments.post.requestBody.content["application/json"].schema;
  expect(recordInput.required.sort()).toEqual([
    "amountHalere",
    "method",
    "paidOn",
    "paymentVersion",
    "requestId",
    "version",
  ]);
  expect(recordInput.properties).toHaveProperty("note");
  expect(recordInput.properties).not.toHaveProperty("organizationId");
  expect(recordInput.properties).not.toHaveProperty("id");
  expect(reverse.requestBody.content["application/json"].schema.required.sort()).toEqual([
    "paymentId",
    "paymentVersion",
    "requestId",
    "version",
  ]);
  expect(payments.post.responses["201"].content["application/json"]).toBeDefined();
  expect(reverse.responses["201"].content["application/json"]).toBeDefined();
  const prepare = api.paths["/invoices/{id}/email"].get;
  const emails = api.paths["/invoices/{id}/emails"];
  const retry = api.paths["/invoices/{id}/emails/retry"].post;
  expect(prepare).toMatchObject({
    operationId: "prepare_invoice_email",
    "x-required-scope": "invoice:send",
  });
  expect(emails.get).toMatchObject({
    operationId: "list_invoice_emails",
    "x-required-scope": "invoice:emails:read",
  });
  expect(emails.post).toMatchObject({
    operationId: "send_invoice_email",
    "x-required-scope": "invoice:send",
  });
  const send = emails.post.requestBody.content["application/json"].schema;
  expect(send.required.sort()).toEqual([
    "expectedFromAddress",
    "message",
    "recipient",
    "replyTo",
    "requestId",
    "subject",
    "version",
  ]);
  expect(send.properties).not.toHaveProperty("fromAddress");
  expect(emails.post.responses["201"].content["application/json"]).toBeDefined();
  expect(retry).toMatchObject({
    operationId: "retry_invoice_email",
    "x-required-scope": "invoice:send",
  });
  expect(
    Object.keys(retry.requestBody.content["application/json"].schema.properties).sort()
  ).toEqual(["deliveryId", "requestId"]);
  const reminder = api.paths["/invoices/{id}/reminder"].get;
  const remind = api.paths["/invoices/{id}/reminders"].post;
  expect(reminder).toMatchObject({
    operationId: "prepare_invoice_reminder",
    "x-required-scope": "invoice:remind",
  });
  expect(reminder.responses["200"].content["application/json"].schema.properties).toMatchObject({
    outstandingHalere: { type: "integer" },
    paymentVersion: { type: "integer" },
    reminderCount: { type: "integer" },
  });
  expect(remind).toMatchObject({
    operationId: "send_invoice_reminder",
    "x-required-scope": "invoice:remind",
  });
  const reminderInput = remind.requestBody.content["application/json"].schema;
  expect(reminderInput.required.sort()).toEqual(
    [...send.required, "lastReminderId", "outstandingHalere", "paymentVersion"].sort()
  );
  expect(reminderInput.properties).not.toHaveProperty("organizationId");
  expect(reminderInput.properties).not.toHaveProperty("id");
  expect(remind.responses["201"].content["application/json"].schema.properties.kind.enum).toContain(
    "reminder"
  );
  expect((await request.get("/api/v1/customers")).status()).toBe(401);
  expect((await request.get("/api/webmcp?business=unknown")).status()).toBe(401);
  expect((await request.get("/directory.csv?business=unknown&view=catalog")).status()).toBe(401);
});
