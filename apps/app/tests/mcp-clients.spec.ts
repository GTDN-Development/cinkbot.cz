import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { register } from "./auth.ts";
import { currentProfile } from "./profile.ts";

const headers = { "x-test-client": "127.0.0.88" };
test.use({ extraHTTPHeaders: headers });

test("MCP clients use independent grants and only the checked permissions", async ({
  page,
  request,
  baseURL,
}) => {
  const resource = baseURL + "/mcp";
  const discovery = await request.get("/.well-known/oauth-authorization-server/api/auth");
  const metadata = await discovery.json();
  expect(metadata.registration_endpoint).toBe(baseURL + "/api/auth/oauth2/register");
  const scope = "directory:read directory:write invoice:send offline_access";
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
  ];
  await page.goto("/registrace");
  await register(page, "Integrace", randomUUID() + "@example.test");
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page.getByLabel("Obec")).toBeVisible();
  const business = await currentProfile(page);
  const clients = new Map<string, string>();
  for (const [name, redirect_uri, token_endpoint_auth_method, ...otherRedirects] of callbacks) {
    const registration = await request.post(metadata.registration_endpoint, {
      headers,
      data: {
        client_name: name === "Grok Bot / Cursor" ? "Cursor" : name,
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
    await expect(page.getByRole("switch", { name: /Odesílat faktury/ })).not.toBeChecked();
    if (name === "Claude") await page.getByRole("switch", { name: /Přidávat/ }).click();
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
  await page.goto(business.path + "/nastaveni/propojene-aplikace");
  const grants = page.getByRole("listitem").filter({ hasText: "MCP" });
  await expect(grants).toHaveCount(callbacks.length);
  await grants
    .filter({ hasText: "Codex" })
    .getByRole("button", { name: "Odebrat přístup" })
    .click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Odebrat přístup" }).click();
  await expect(grants).toHaveCount(callbacks.length - 1);
  for (const [name, access] of clients) {
    const res = await tools(access);
    expect(res.status()).toBe(name === "Codex" ? 401 : 200);
    if (res.status() === 200) {
      const body = await res.text();
      expect(body).toContain('"name":"list_customers"');
      expect(body.includes('"name":"create_customer"')).toBe(name === "Claude");
      expect(body).not.toContain('"name":"send_invoice_email"');
    }
  }
});
