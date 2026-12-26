import { requireMcpAuth } from "@better-auth/mcp";
import { z } from "zod";
import type { RequestEvent } from "@sveltejs/kit";
import {
  mcpClientMetadata,
  mcpRegistrationEnabled,
  listPermissions,
  oauthScopes,
  OperationError,
  type OAuthActor,
  type Permission,
} from "@cinkbot/core";
import { services } from "./services.ts";

// Public OAuth routes only. Consent, password and organization changes all go
// through app-owned server actions that validate the member and selected profile.
const providerPaths = new Set([
  "/api/auth/error",
  "/api/auth/jwks",
  "/api/auth/.well-known/oauth-authorization-server",
  "/.well-known/oauth-authorization-server/api/auth",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-protected-resource/api/v1",
  "/api/auth/oauth2/authorize",
  "/api/auth/oauth2/token",
  "/api/auth/oauth2/register",
  "/api/auth/oauth2/revoke",
  "/api/auth/oauth2/introspect",
]);

export async function oauthEndpoint(event: RequestEvent) {
  const path = event.url.pathname;
  if (!providerPaths.has(path)) return null;
  const { auth, origin } = services();
  if (event.url.origin !== origin) return new Response(null, { status: 403 });
  const headers = new Headers(event.request.headers);
  headers.set("x-cinkbot-client-ip", event.getClientAddress());
  let request: Request;
  if (path === "/api/auth/oauth2/register") {
    if (!mcpRegistrationEnabled(origin)) return new Response(null, { status: 404 });
    if (event.request.method !== "POST")
      return new Response(null, { status: 405, headers: { allow: "POST" } });
    if (headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
      return Response.json({ error: "invalid_client_metadata" }, { status: 400 });
    const data = mcpClientMetadata(await event.request.json().catch(() => null));
    if ("error" in data) return Response.json(data, { status: 400 });
    // Register the validated public metadata, never the original request body.
    headers.delete("content-length");
    request = new Request(event.url, { method: "POST", headers, body: JSON.stringify(data) });
  } else if (path === "/.well-known/oauth-authorization-server") {
    request = new Request(new URL("/api/auth" + path, event.url), {
      method: event.request.method,
      headers,
    });
  } else {
    request = new Request(event.request, { headers });
  }
  if (path === "/.well-known/oauth-protected-resource/api/v1") {
    return Response.json(
      {
        resource: origin + "/api/v1",
        authorization_servers: [origin + "/api/auth"],
        bearer_methods_supported: ["header"],
        scopes_supported: oauthScopes.filter((scope) => scope !== "offline_access"),
      },
      { headers: { "access-control-allow-origin": "*" } }
    );
  }
  const result = await auth.handler(request);
  const response = new Response(result.body, { status: result.status, headers: result.headers });
  if (path.includes("/.well-known/") || path === "/api/auth/jwks")
    response.headers.set("access-control-allow-origin", "*");
  return response;
}

const claims = z.object({
  sub: z.string().min(1),
  client_id: z.string().min(1),
  cinkbot_grant: z.string().min(1),
  cinkbot_profile: z.string().min(1),
  scope: z.string().min(1),
  exp: z.number(),
});

export async function withBearer(
  request: Request,
  surface: "rest" | "mcp",
  run: (actor: OAuthActor, permissions: readonly Permission[]) => Promise<Response>
): Promise<Response> {
  const { auth, db, origin } = services();
  const caller = request.headers.get("origin");
  if (new URL(request.url).origin !== origin || (caller && caller !== origin))
    return new Response(null, { status: 403 });
  const path = surface === "mcp" ? "/mcp" : "/api/v1";
  const invalid = () =>
    new Response(null, {
      status: 401,
      headers: {
        "www-authenticate":
          'Bearer error="invalid_token", resource_metadata="' +
          origin +
          "/.well-known/oauth-protected-resource" +
          path +
          '"',
      },
    });
  const response = await requireMcpAuth(
    auth,
    async (_request, token) => {
      const parsed = claims.safeParse(token);
      if (!parsed.success) return invalid();
      const { sub, client_id, cinkbot_profile, cinkbot_grant, scope, exp } = parsed.data;
      const actor: OAuthActor = {
        userId: sub,
        surface,
        oauth: {
          organizationId: cinkbot_profile,
          clientId: client_id,
          grantId: cinkbot_grant,
          scopes: scope.split(/\s+/),
          expiresAt: exp,
        },
      };
      let permissions;
      try {
        permissions = await listPermissions(db, actor, cinkbot_profile);
      } catch (cause) {
        if (cause instanceof OperationError) return invalid();
        throw cause;
      }
      return run(actor, permissions);
    },
    { resource: origin + path }
  )(request);
  if (surface === "rest" && response.status === 401) {
    return Response.json(
      { error: { code: "unauthorized", message: "A valid API access token is required." } },
      {
        status: 401,
        headers: { "www-authenticate": response.headers.get("www-authenticate") ?? "Bearer" },
      }
    );
  }
  return response;
}
