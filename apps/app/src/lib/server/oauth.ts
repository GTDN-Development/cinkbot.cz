import { requireMcpAuth } from "@better-auth/mcp";
import { z } from "zod";
import type { RequestEvent } from "@sveltejs/kit";
import {
  isLocalOrigin,
  listPermissions,
  oauthScopes,
  OperationError,
  type OAuthActor,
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

// Allow native development clients with a loopback callback. Never register
// server-side fetch targets or allow a client to bypass interactive consent.
const registration = z.strictObject({
  redirect_uris: z
    .array(
      z.url().refine((value) => {
        const url = new URL(value);
        return (
          ["http:", "https:"].includes(url.protocol) &&
          isLocalOrigin(value) &&
          !url.username &&
          !url.password &&
          !url.hash
        );
      })
    )
    .min(1)
    .max(10),
  token_endpoint_auth_method: z.literal("none").optional(),
  application_type: z.literal("native").optional(),
  grant_types: z.array(z.enum(["authorization_code", "refresh_token"])).optional(),
  response_types: z.array(z.literal("code")).optional(),
  client_name: z.string().trim().min(1).max(100).optional(),
  client_uri: z.url().optional(),
  scope: z.string().optional(),
});

export async function oauthEndpoint(event: RequestEvent) {
  const path = event.url.pathname;
  if (!providerPaths.has(path)) return null;
  const { auth, origin } = services();
  if (event.url.origin !== origin) return new Response(null, { status: 403 });
  if (path === "/api/auth/oauth2/register") {
    if (!isLocalOrigin(origin)) return new Response(null, { status: 404 });
    const data = await event.request
      .clone()
      .json()
      .catch(() => null);
    if (
      event.request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
      !registration.safeParse(data).success
    ) {
      return Response.json({ error: "invalid_client_metadata" }, { status: 400 });
    }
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
  const headers = new Headers(event.request.headers);
  headers.set("x-cinkbot-client-ip", event.getClientAddress());
  const request =
    path === "/.well-known/oauth-authorization-server"
      ? new Request(new URL("/api/auth" + path, event.url), {
          method: event.request.method,
          headers,
        })
      : new Request(event.request, { headers });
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
  run: (actor: OAuthActor) => Promise<Response>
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
      try {
        await listPermissions(db, actor, cinkbot_profile);
      } catch (cause) {
        if (cause instanceof OperationError) return invalid();
        throw cause;
      }
      return run(actor);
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
