import { randomUUID } from "node:crypto";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createDatabase, oauthClient, oauthClientResource } from "@cinkbot/db";
import { createAuth, mcpClientMetadata, mcpRegistrationEnabled } from "../src/index.ts";

if (process.env.CINKBOT_TEST_DB !== "1") throw new Error("Run pnpm test with Docker running.");
const db = createDatabase(process.env.DATABASE_URL!);
afterAll(() => db.$client.end());
afterEach(() => vi.unstubAllEnvs());

const origin = "https://billing.example.test";
const codex = {
  client_name: "Codex",
  redirect_uris: ["http://127.0.0.1:54897/callback"],
  grant_types: ["authorization_code", "refresh_token"],
  token_endpoint_auth_method: "none",
  response_types: ["code"],
  scope: "directory:read directory:write offline_access",
  application_type: "native",
};
const vscode = {
  ...codex,
  client_name: "Visual Studio Code",
  client_uri: "https://code.visualstudio.com",
  redirect_uris: [
    "https://insiders.vscode.dev/redirect",
    "https://vscode.dev/redirect",
    "http://127.0.0.1/",
    "http://127.0.0.1:33418/",
  ],
};
const claude = "https://claude.ai/api/mcp/auth_callback";
const chatgpt = "https://chatgpt.com/connector_platform_oauth_redirect";
const grok = {
  client_name: "Cursor",
  redirect_uris: [
    "https://www.cursor.com/agents/mcp/oauth/callback",
    "http://localhost:8787/callback",
  ],
  token_endpoint_auth_method: "none",
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  logo_uri: "https://example.test/logo.svg",
  scope: "directory:read offline_access",
};

it("keeps dynamic registration local unless explicitly enabled on HTTPS", () => {
  vi.stubEnv("CINKBOT_MCP_REGISTRATION", "0");
  expect(mcpRegistrationEnabled(origin)).toBe(false);
  expect(mcpRegistrationEnabled("http://127.0.0.1:5184")).toBe(true);
  expect(mcpClientMetadata(codex)).toMatchObject(codex);
  expect(mcpClientMetadata({ redirect_uris: [claude] })).toMatchObject({
    error: "invalid_redirect_uri",
  });
  expect(mcpClientMetadata(grok)).toMatchObject({ error: "invalid_redirect_uri" });
  expect(mcpClientMetadata(vscode)).toMatchObject({ error: "invalid_redirect_uri" });
  vi.stubEnv("CINKBOT_MCP_REGISTRATION", "1");
  expect(mcpRegistrationEnabled(origin)).toBe(true);
  expect(mcpRegistrationEnabled("http://billing.example.test")).toBe(false);
});

it("accepts only published Grok and Cursor callbacks together as a public client", () => {
  vi.stubEnv("CINKBOT_MCP_REGISTRATION", "1");
  const [web, desktop] = grok.redirect_uris;
  const all = [
    ...grok.redirect_uris,
    "https://www.cursor.com/bot/mcp/oauth/callback",
    "https://grok.com/connectors-oauth-exchange-code/",
    "http://127.0.0.1:8787/callback",
  ];
  for (const redirects of [grok.redirect_uris, all, [desktop, web], [web]]) {
    const client = mcpClientMetadata({ ...grok, client_name: "Other", redirect_uris: redirects });
    expect(client).toMatchObject({
      client_name: "Grok Bot / Cursor",
      application_type: redirects.includes(desktop) ? "native" : "web",
      redirect_uris: redirects,
      token_endpoint_auth_method: "none",
    });
    expect(client).not.toHaveProperty("logo_uri");
  }
  for (const uri of [
    claude,
    chatgpt,
    "http://localhost:8788/callback",
    "http://127.0.0.1:8787/other",
    "https://www.cursor.com.example.test/agents/mcp/oauth/callback",
    web + "?next=elsewhere",
    web + "#other",
    "cursor://anysphere.cursor-mcp/oauth/callback",
  ]) {
    expect(mcpClientMetadata({ ...grok, redirect_uris: [web, desktop, uri] })).toMatchObject({
      error: "invalid_redirect_uri",
    });
  }
  expect(
    mcpClientMetadata({ ...grok, token_endpoint_auth_method: "client_secret_post" })
  ).toMatchObject({ error: "invalid_client_metadata" });
  expect(mcpClientMetadata({ ...grok, application_type: "web" })).toMatchObject({
    error: "invalid_client_metadata",
  });
});

it("accepts VS Code without mixing hosted providers or passing client URLs on", () => {
  vi.stubEnv("CINKBOT_MCP_REGISTRATION", "1");
  const client = mcpClientMetadata({ ...vscode, client_name: "Other" });
  expect(client).toMatchObject({
    client_name: "Visual Studio Code",
    application_type: "native",
    token_endpoint_auth_method: "none",
    redirect_uris: vscode.redirect_uris,
  });
  expect(client).not.toHaveProperty("client_uri");
  for (const uri of [
    grok.redirect_uris[0],
    claude,
    "https://vscode.dev/other",
    "http://127.0.0.1:33418/other",
  ]) {
    const result = mcpClientMetadata({ ...vscode, redirect_uris: [...vscode.redirect_uris, uri] });
    expect(result).toMatchObject({ error: "invalid_redirect_uri" });
    expect(JSON.stringify(result)).not.toContain(uri);
  }
});

it("limits callbacks to a single hosted provider or native loopback and strips display URLs", () => {
  vi.stubEnv("CINKBOT_MCP_REGISTRATION", "1");
  for (const [callback, name] of [
    [claude, "Claude"],
    [chatgpt, "ChatGPT"],
  ]) {
    const client = mcpClientMetadata({
      redirect_uris: [callback],
      client_name: "Other",
      logo_uri: "https://example.test/a",
    });
    expect(client).toMatchObject({ client_name: name, application_type: "web" });
    expect(client).not.toHaveProperty("logo_uri");
  }
  for (const uris of [
    [claude, chatgpt],
    [chatgpt, ...codex.redirect_uris],
    [claude + "/other"],
    ["https://example.test/callback"],
    ["http://localhost.example.test/callback"],
    ["http://user@localhost/callback"],
    ["http://localhost:3210/cb#fragment"],
  ]) {
    expect(mcpClientMetadata({ redirect_uris: uris })).toMatchObject({
      error: "invalid_redirect_uri",
    });
  }
  for (const extra of [
    { skip_consent: true },
    { require_pkce: false },
    { grant_types: ["client_credentials"] },
    { resources: [origin + "/api/v1"] },
    { jwks_uri: "https://example.test/keys" },
  ]) {
    expect(mcpClientMetadata({ ...codex, ...extra })).toMatchObject({
      error: "invalid_client_metadata",
    });
  }
});

it("publishes DCR on an opted-in installation and links new clients to MCP only", async () => {
  vi.stubEnv("CINKBOT_MCP_REGISTRATION", "1");
  const auth = createAuth(db, origin, randomUUID());
  const discovery = await auth.handler(
    new Request(origin + "/.well-known/oauth-authorization-server/api/auth")
  );
  const metadata = await discovery.json();
  expect(metadata.registration_endpoint).toBe(origin + "/api/auth/oauth2/register");
  expect(metadata.token_endpoint_auth_methods_supported).toContain("none");
  expect(metadata.authorization_response_iss_parameter_supported).toBe(true);
  for (const client of [
    codex,
    vscode,
    grok,
    { redirect_uris: [claude], token_endpoint_auth_method: "none" },
    { redirect_uris: [chatgpt], token_endpoint_auth_method: "client_secret_post" },
  ]) {
    const response = await auth.handler(
      new Request(metadata.registration_endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", "x-cinkbot-client-ip": "127.0.0.44" },
        body: JSON.stringify(mcpClientMetadata(client)),
      })
    );
    expect(response.status).toBe(201);
    const { client_id } = await response.json();
    const [stored] = await db
      .select({ skipConsent: oauthClient.skipConsent })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, client_id));
    expect(stored.skipConsent).toBeFalsy();
    const authorize = new URL(metadata.authorization_endpoint);
    authorize.search = new URLSearchParams({
      client_id,
      redirect_uri: client.redirect_uris[0],
      resource: origin + "/mcp",
      scope: "directory:read",
      response_type: "code",
      state: randomUUID(),
    }).toString();
    const missingChallenge = await auth.handler(new Request(authorize));
    const callback = new URL(missingChallenge.headers.get("location")!);
    expect(callback.searchParams.get("error")).toBe("invalid_request");
    expect(callback.searchParams.get("iss")).toBe(origin + "/api/auth");
    const links = await db
      .select({ resource: oauthClientResource.resourceId })
      .from(oauthClientResource)
      .where(eq(oauthClientResource.clientId, client_id));
    expect(links).toEqual([{ resource: origin + "/mcp" }]);
  }
});
