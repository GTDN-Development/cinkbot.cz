import { customerRecord } from "@cinkbot/core/directory";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  Client,
  StreamableHTTPClientTransport,
  discoverOAuthProtectedResourceMetadata,
  discoverAuthorizationServerMetadata,
} from "@modelcontextprotocol/client";
import { expect, test } from "@playwright/test";
import { register as registerAccount } from "./auth.ts";
import { currentProfile } from "./profile.ts";

const clientAddress = { "x-test-client": "127.0.0.5" };
test.use({ extraHTTPHeaders: clientAddress });

test("the SDK discovers both resources and their authorization server from public URLs", async ({
  baseURL,
  request,
}) => {
  const localFetch = async (input: string | URL, init?: RequestInit) => {
    const target = new URL(input);
    expect(target.origin).toBe(baseURL);
    const headers = new Headers(init?.headers);
    headers.set("x-test-client", clientAddress["x-test-client"]);
    return fetch(target, { ...init, headers, redirect: "error" });
  };
  for (const path of ["/api/v1", "/mcp"]) {
    const target = baseURL + path;
    const response =
      path === "/mcp"
        ? await request.post(target, {
            headers: { accept: "application/json, text/event-stream" },
            data: { jsonrpc: "2.0", method: "tools/list", id: 2 },
          })
        : await request.get(target + "/invoices");
    expect(response.status()).toBe(401);
    expect(response.headers()["www-authenticate"]).toContain(
      'resource_metadata="' + baseURL + "/.well-known/oauth-protected-resource" + path + '"'
    );
    const resource = await discoverOAuthProtectedResourceMetadata(target, {}, localFetch);
    expect(resource.resource).toBe(target);
    expect(resource.authorization_servers).toEqual([baseURL + "/api/auth"]);
    const issuer = resource.authorization_servers![0];
    const server = await discoverAuthorizationServerMetadata(issuer, { fetchFn: localFetch });
    expect(server?.issuer).toBe(issuer);
    expect(server?.code_challenge_methods_supported).toContain("S256");
  }
});

test("REST and MCP honor the profile, scope, audience and lifetime of each consent", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(60_000);
  await using listener = createServer((_request, response) => response.end("OK"));
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Missing callback address");
  const callback = "http://127.0.0.1:" + address.port + "/callback";
  const scope = "directory:read directory:write offline_access";
  const customers = baseURL + "/api/v1/customers";
  const mcp = new URL("/mcp", baseURL);
  const discovery = await page.request.get("/.well-known/oauth-authorization-server/api/auth");
  expect(discovery.ok()).toBeTruthy();
  expect((await discovery.json()).code_challenge_methods_supported).toContain("S256");
  expect(
    (await page.request.post("/api/auth/oauth2/consent", { data: { accept: true } })).status()
  ).toBe(404);
  expect((await page.request.post("/api/auth/organization/create", { data: {} })).status()).toBe(
    404
  );
  const rejected = await page.request.post("/api/auth/oauth2/register", {
    data: { redirect_uris: ["https://example.test/"] },
  });
  expect(rejected.status()).toBe(400);
  expect(await rejected.json()).toMatchObject({
    error: "invalid_redirect_uri",
    error_description: expect.stringContaining("loopback"),
  });

  const register = async (name: string) => {
    const response = await fetch(baseURL + "/api/auth/oauth2/register", {
      method: "POST",
      headers: { ...clientAddress, "content-type": "application/json" },
      body: JSON.stringify({
        client_name: name,
        application_type: "native",
        redirect_uris: [callback],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope,
      }),
    });
    expect(response.status).toBeLessThan(300);
    return (await response.json()).client_id as string;
  };
  const id = await register("Read only");
  const writer = await register("Writer");

  const email = randomUUID() + "@example.test";
  await page.goto("/registrace");
  const password = await registerAccount(page, "Test OAuth", email);
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page.getByLabel("Obec")).toBeVisible();
  const { id: business, path, slug } = await currentProfile(page);
  const settings = path + "/nastaveni/propojene-aplikace";
  await page.goto("/novy-profil/" + slug);
  await page.getByLabel("Jméno nebo název firmy").fill("Other profile");
  await page.getByRole("button", { name: "Vytvořit profil" }).click();
  await expect(page.getByLabel("Obec")).toBeVisible();
  const { id: other } = await currentProfile(page);
  expect(other).not.toBe(business);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.context().clearCookies();

  async function connect(client_id: string, resource: string, login = false) {
    const code_verifier = randomBytes(32).toString("base64url");
    const state = randomUUID();
    const query = new URLSearchParams({
      client_id,
      resource,
      scope,
      state,
      redirect_uri: callback,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(code_verifier).digest("base64url"),
    });
    await page.goto("/api/auth/oauth2/authorize?" + query);
    if (login) {
      await page.getByLabel("E-mail").fill(email, { timeout: 5000 });
      await page.getByLabel("Heslo").fill(password);
      await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
    }
    await expect(page.getByRole("heading", { name: /Připojit aplikaci/ })).toBeVisible();
    if (login) {
      const modified = new URL(page.url());
      modified.searchParams.set("scope", "directory:write");
      expect((await page.request.get(modified.href)).status()).toBe(400);
    }
    const selector = page.getByRole("combobox", { name: "Fakturační profil" });
    await expect(selector).toHaveValue("");
    const enableAll = page.getByRole("button", { name: "Zapnout vše" });
    await expect(enableAll).toBeDisabled();
    if (login) {
      await selector.selectOption(other);
      await enableAll.click();
      await expect(page.getByRole("checkbox", { name: "Zápis" })).toBeChecked();
    }
    await selector.selectOption(business);
    await expect(page.getByRole("checkbox", { name: "Zápis" })).not.toBeChecked();
    await page.locator("summary").filter({ hasText: "Čtení" }).click();
    await page.locator("summary").filter({ hasText: "Zápis" }).click();
    const permission = page.getByRole("switch", { name: /Přidávat/ });
    await expect(permission).toBeVisible();
    await expect(page.getByRole("switch", { name: /Číst kontakty/ })).toHaveAccessibleDescription(
      /kontaktní údaje a poznámky/
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360
    );
    await expect(selector).toHaveValue(business);
    await expect(permission).not.toBeChecked();
    if (client_id === writer) await permission.click();
    await page.getByRole("checkbox", { name: "Přístup na pozadí" }).click();
    await page.getByRole("button", { name: "Povolit přístup" }).click();
    await page.waitForURL((url) => url.href.startsWith(callback + "?"), { timeout: 5000 });
    const result = new URL(page.url()).searchParams;
    expect(result.get("state")).toBe(state);
    expect(result.has("code")).toBeTruthy();
    // A cookie-bearing cross-origin form must still pass through SvelteKit's CSRF checks.
    expect(
      (
        await page.request.post("/api/auth/oauth2/token", {
          headers: { origin: "https://other.example.test", cookie: "example=1" },
          form: { grant_type: "authorization_code" },
        })
      ).status()
    ).toBe(403);
    const exchange = await fetch(baseURL + "/api/auth/oauth2/token", {
      method: "POST",
      headers: clientAddress,
      body: new URLSearchParams({
        client_id,
        grant_type: "authorization_code",
        code: result.get("code")!,
        resource,
        redirect_uri: callback,
        code_verifier,
      }),
    });
    expect(exchange.status).toBe(200);
    const token = await exchange.json();
    expect(token.scope).toBe(client_id === writer ? scope : "directory:read offline_access");
    expect(Boolean(token.refresh_token)).toBe(true);
    return token as { access_token: string; refresh_token: string };
  }
  const headers = (token: string) => ({ authorization: "Bearer " + token });
  const get = (token: string) => fetch(customers, { headers: headers(token) });
  const restRequestId = randomUUID();
  const create = (token: string) =>
    fetch(customers, {
      method: "POST",
      headers: { ...headers(token), "content-type": "application/json" },
      body: JSON.stringify({ name: "Test REST", requestId: restRequestId }),
    });
  const refresh = (refresh_token: string) =>
    fetch(baseURL + "/api/auth/oauth2/token", {
      method: "POST",
      headers: clientAddress,
      body: new URLSearchParams({
        client_id: id,
        grant_type: "refresh_token",
        resource: baseURL + "/api/v1",
        refresh_token,
      }),
    });
  const first = await connect(id, baseURL + "/api/v1", true);
  const renewed = await refresh(first.refresh_token);
  expect(renewed.status).toBe(200);
  const { access_token: apiToken, refresh_token: rotated } = await renewed.json();
  expect((await get(apiToken)).status).toBe(200);
  expect((await create(apiToken)).status).toBe(403);
  const { access_token: apiWriter } = await connect(writer, baseURL + "/api/v1");
  const restContact = await create(apiWriter);
  expect(restContact.status).toBe(201);
  expect(await (await create(apiWriter)).json()).toEqual(await restContact.json());

  const { access_token: mcpToken } = await connect(id, mcp.href);
  expect((await get(mcpToken)).status).toBe(401);
  const list = (token: string) =>
    fetch(mcp, {
      method: "POST",
      headers: {
        ...headers(token),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
    });
  expect((await list(apiToken)).status).toBe(401);
  const client = new Client({ name: "test", version: "0.1.0" });
  const authorized = new Client({ name: "writer", version: "0.1.0" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => mcpToken } }),
      { timeout: 5000 }
    );
    const { tools } = await client.listTools();
    expect(client.getInstructions()).toContain("Omit organizationId only at the top level");
    expect(client.getInstructions()).toContain("Keep nested organizationId fields");
    expect(tools.find((t) => t.name === "list_customers")).toMatchObject({
      inputSchema: { properties: { organizationId: { const: business } }, required: [] },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    });
    expect(tools.find((t) => t.name === "lookup_customer_in_ares")?.annotations).toMatchObject({
      readOnlyHint: true,
      openWorldHint: true,
    });
    expect(tools.map((t) => t.name)).not.toContain("create_customer");
    expect((await client.callTool({ name: "list_customers" })).structuredContent).toMatchObject({
      items: [{ name: "Test REST", organizationId: business }],
    });
    const invalid = await client.callTool({
      name: "list_customers",
      arguments: { limit: 0, search: "private input" },
    });
    expect(invalid.structuredContent).toMatchObject({
      error: { code: "invalid_input", issues: [{ field: "limit", code: "too_small" }] },
    });
    expect(JSON.stringify(invalid)).not.toContain("private input");
    const read = (organizationId: string) =>
      client.callTool({ name: "list_customers", arguments: { organizationId } });
    expect((await read(business)).structuredContent).toMatchObject({
      items: [{ name: "Test REST" }],
    });
    expect((await read(other)).isError).toBeTruthy();
    expect(
      (
        await client.callTool({
          name: "create_customer",
          arguments: { organizationId: business, name: "forbidden" },
        })
      ).isError
    ).toBeTruthy();
    const { access_token: writeToken } = await connect(writer, mcp.href);
    await authorized.connect(
      new StreamableHTTPClientTransport(mcp, { authProvider: { token: async () => writeToken } }),
      { timeout: 5000 }
    );
    const writable = (await authorized.listTools()).tools;
    expect(writable.find((t) => t.name === "create_customer")).toMatchObject({
      inputSchema: { required: ["name"] },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    });
    expect(writable.find((t) => t.name === "update_customer")?.annotations).toMatchObject({
      destructiveHint: true,
    });
    const mismatch = await authorized.callTool({
      name: "create_customer",
      arguments: { organizationId: other, name: "Wrong profile" },
    });
    expect(mismatch.structuredContent).toMatchObject({ error: { code: "access_denied" } });
    const creation = {
      name: "create_customer",
      arguments: { name: "Test MCP", requestId: randomUUID() },
    };
    const created = await authorized.callTool(creation);
    expect(created.structuredContent).toMatchObject({ name: "Test MCP", organizationId: business });
    expect((await authorized.callTool(creation)).structuredContent).toEqual(
      created.structuredContent
    );
    expect((await (await get(apiToken)).json()).total).toBe(2);
    const { id: customerId } = customerRecord.parse(created.structuredContent);
    const record = customers + "/" + customerId;
    const update = (token: string, method: "PUT" | "PATCH", body: object) =>
      fetch(record, {
        method,
        headers: { ...headers(token), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const fields = {
      name: "Test MCP Říčany",
      ico: "00123456",
      dic: "",
      city: "Říčany",
      street: "",
      postalCode: "",
      email: "",
      phone: "",
      note: "",
      version: 1,
    };
    expect((await update(apiToken, "PUT", fields)).status).toBe(403);
    expect((await update(apiWriter, "PUT", { ...fields, organizationId: other })).status).toBe(400);
    expect(await (await update(apiWriter, "PUT", fields)).json()).toMatchObject({
      city: "Říčany",
      version: 2,
    });
    expect((await authorized.callTool(creation)).structuredContent).toMatchObject({
      error: { code: "conflict" },
    });
    const stale = await update(apiWriter, "PATCH", { archived: true, version: 1 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: "conflict" } });
    const archive = (version: number) =>
      authorized.callTool({
        name: "set_customer_archived",
        arguments: { organizationId: business, id: customerId, version, archived: true },
      });
    expect((await archive(1)).structuredContent).toMatchObject({ error: { code: "conflict" } });
    expect((await archive(2)).structuredContent).toMatchObject({ version: 3, archived: true });
    const filtered = await fetch(customers + "?search=ricany&archived=true", {
      headers: headers(apiToken),
    });
    expect(await filtered.json()).toMatchObject({ total: 1, items: [{ id: customerId }] });
    const match = await fetch(customers + "/by-ico?ico=00123456", { headers: headers(apiToken) });
    expect(await match.json()).toMatchObject({ match: { id: customerId, archived: true } });
    await page.goto(settings);
    const grants = page.getByRole("listitem").filter({ hasText: "Read only" });
    await expect(grants).toHaveCount(2);
    for (const channel of ["MCP", "REST API"]) {
      const grant = grants.filter({ hasText: channel });
      await grant.getByRole("button", { name: "Odebrat přístup" }).click();
      const confirm = page.getByRole("alertdialog");
      await expect(confirm).toContainText(channel);
      await expect(confirm).toContainText("Test OAuth");
      await expect(confirm).toContainText(/#[A-Z0-9]{6}/);
      await confirm.getByRole("button", { name: "Odebrat přístup" }).click();
      await expect(grant).toHaveCount(0);
      await expect(page.getByText(/Přístup odebrán/)).toBeVisible();
      if (channel === "MCP") expect((await get(apiToken)).status).toBe(200);
    }
    expect((await get(apiToken)).status).toBe(401);
    expect((await list(mcpToken)).status).toBe(401);
    expect((await get(apiWriter)).status).toBe(200);
    const { access_token: replacement } = await connect(id, baseURL + "/api/v1");
    expect((await get(replacement)).status).toBe(200);
    expect((await refresh(rotated)).status).toBe(400);
    expect((await get(apiToken)).status).toBe(401);
  } finally {
    await Promise.all([client.close(), authorized.close()]);
  }
});
