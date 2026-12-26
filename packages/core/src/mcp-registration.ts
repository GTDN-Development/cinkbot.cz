import { z } from "zod";

export function isLocalOrigin(origin: string) {
  return ["127.0.0.1", "[::1]", "localhost"].includes(new URL(origin).hostname);
}

export function mcpRegistrationEnabled(origin: string) {
  return (
    isLocalOrigin(origin) ||
    (new URL(origin).protocol === "https:" && process.env.CINKBOT_MCP_REGISTRATION === "1")
  );
}

// Use exact hosted callbacks. A client-supplied name or homepage proves nothing
// about who receives the authorization code.
const hosted = new Map([
  ["https://chatgpt.com/connector_platform_oauth_redirect", "ChatGPT"],
  ["https://claude.ai/api/mcp/auth_callback", "Claude"],
]);

// Grok Bot and Cursor register web and desktop redirects together. Match the
// published endpoints individually (https://cursor.com/oauth/mcp-client.json).
const cursorWeb = new Set([
  "https://www.cursor.com/agents/mcp/oauth/callback",
  "https://www.cursor.com/bot/mcp/oauth/callback",
  "https://grok.com/connectors-oauth-exchange-code/",
]);
const cursorDesktop = new Set(["http://localhost:8787/callback", "http://127.0.0.1:8787/callback"]);

function localCallback(uri: string) {
  const url = new URL(uri);
  return (
    url.protocol === "http:" &&
    isLocalOrigin(uri) &&
    !url.username &&
    !url.password &&
    url.href === uri &&
    !uri.includes("#") &&
    !uri.includes("?")
  );
}

function callbackPolicy(redirects: string[]) {
  if (redirects.every(localCallback))
    return { name: undefined, applicationType: "native", publicOnly: true };
  if (process.env.CINKBOT_MCP_REGISTRATION !== "1") return null;
  const name = redirects.length === 1 ? hosted.get(redirects[0]) : undefined;
  if (name) return { name, applicationType: "web", publicOnly: false };
  if (!redirects.every((uri) => cursorWeb.has(uri) || cursorDesktop.has(uri))) return null;
  // An HTTP loopback requires native-client rules, even alongside HTTPS.
  return {
    name: "Grok Bot / Cursor",
    applicationType: redirects.some((uri) => cursorDesktop.has(uri)) ? "native" : "web",
    publicOnly: true,
  };
}

const metadata = z.strictObject({
  redirect_uris: z.array(z.url().max(512)).min(1).max(10),
  token_endpoint_auth_method: z
    .enum(["none", "client_secret_basic", "client_secret_post"])
    .optional(),
  application_type: z.enum(["native", "web"]).optional(),
  grant_types: z
    .array(z.enum(["authorization_code", "refresh_token"]))
    .min(1)
    .max(2)
    .optional(),
  response_types: z.tuple([z.literal("code")]).optional(),
  client_name: z.string().trim().min(1).max(100).optional(),
  scope: z.string().max(1024).optional(),
  // Some clients send these descriptive fields. Never pass them to the provider.
  client_uri: z.url().max(512).optional(),
  logo_uri: z.url().max(512).optional(),
  software_id: z.string().max(128).optional(),
  software_version: z.string().max(128).optional(),
});

export function mcpClientMetadata(input: unknown) {
  const parsed = metadata.safeParse(input);
  if (!parsed.success) return null;
  const data = parsed.data;
  if (data.grant_types && !data.grant_types.includes("authorization_code")) return null;
  const policy = callbackPolicy(data.redirect_uris);
  if (!policy || (data.application_type && data.application_type !== policy.applicationType))
    return null;
  const authMethod =
    data.token_endpoint_auth_method ?? (policy.publicOnly ? "none" : "client_secret_basic");
  if (policy.publicOnly && authMethod !== "none") return null;
  return {
    client_name: policy.name ?? data.client_name ?? "Místní aplikace",
    application_type: policy.applicationType,
    redirect_uris: data.redirect_uris,
    token_endpoint_auth_method: authMethod,
    grant_types: data.grant_types,
    response_types: data.response_types,
    scope: data.scope,
  };
}
