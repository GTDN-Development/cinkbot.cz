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
  const redirects = data.redirect_uris;
  const host = redirects.length === 1 ? hosted.get(redirects[0]) : undefined;
  if (host) {
    if (process.env.CINKBOT_MCP_REGISTRATION !== "1" || data.application_type === "native")
      return null;
  } else {
    if (
      data.application_type === "web" ||
      (data.token_endpoint_auth_method && data.token_endpoint_auth_method !== "none")
    )
      return null;
    for (const uri of redirects) {
      const url = new URL(uri);
      if (
        url.protocol !== "http:" ||
        !isLocalOrigin(uri) ||
        url.username ||
        url.password ||
        url.href !== uri ||
        uri.includes("#") ||
        uri.includes("?")
      )
        return null;
    }
  }
  return {
    client_name: host ?? data.client_name ?? "Místní aplikace",
    application_type: host ? "web" : "native",
    redirect_uris: redirects,
    token_endpoint_auth_method:
      data.token_endpoint_auth_method ?? (host ? "client_secret_basic" : "none"),
    grant_types: data.grant_types,
    response_types: data.response_types,
    scope: data.scope,
  };
}
