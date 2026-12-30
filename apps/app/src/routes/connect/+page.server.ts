import { missingReadScope } from "@cinkbot/core/scope-pairs";
import { error, fail, redirect, type RequestEvent } from "@sveltejs/kit";
import {
  accessTokenMinutes,
  approveIntegration,
  delegatedPermissions,
  listBusinesses,
  OperationError,
  oauthScopes,
} from "@cinkbot/core";
import { identity, services } from "../../lib/server/services.ts";
import { authRequest } from "../../lib/server/credentials.ts";
import { signedQuery, invalidRequest, continueOAuth } from "../../lib/server/oauth-form.ts";
import type { Actions, PageServerLoad } from "./$types";

async function details(event: RequestEvent) {
  const query = await signedQuery(event);
  const current = await identity(event.request.headers);
  if (!current) redirect(303, "/connect/login?" + query);
  const { auth, db, origin } = services();
  const client = await auth.api
    .getOAuthClientPublic({
      headers: event.request.headers,
      query: { client_id: query.get("client_id")! },
    })
    .catch(invalidRequest);
  const requested = query.get("scope")!.split(" ");
  const businesses = await listBusinesses(db, current.user.id);
  return {
    actor: current.actor,
    info: {
      accessTokenMinutes,
      clientName: client.client_name || client.client_id,
      email: current.user.email,
      owner: current.user.id,
      redirectUri: query.get("redirect_uri")!,
      resource: query.get("resource") === origin + "/mcp" ? "MCP" : "REST API",
      scopes: oauthScopes.filter((scope) => requested.includes(scope)),
      businesses: businesses.map((business) => ({
        ...business,
        permissions: delegatedPermissions(business.role),
      })),
    },
    query: query.toString(),
  };
}

export const load: PageServerLoad = async (event) => (await details(event)).info;

export const actions: Actions = {
  default: async (event) => {
    const { info, query, actor } = await details(event);
    const form = await event.request.formData();
    if (form.get("owner") !== info.owner)
      error(409, "Přihlášený účet se změnil. Zkontrolujte připojení znovu.");
    const decision = form.get("decision");
    if (decision === "switch") {
      if (!(await authRequest(event, "sign-out", {})).ok)
        return fail(503, { message: "Účet se nepodařilo přepnout." });
      redirect(303, "/connect/login?" + query);
    }
    if (decision === "deny")
      return continueOAuth(
        await authRequest(event, "oauth2/consent", { accept: false, oauth_query: query })
      );
    if (decision !== "allow") invalidRequest();
    const organizationId = String(form.get("organizationId") ?? "");
    // Keep token scopes stable regardless of how the consent screen groups them.
    const submitted = new Set(form.getAll("scope").map(String));
    const scopes = info.scopes.filter((scope) => submitted.has(scope));
    if (submitted.size !== scopes.length) invalidRequest();
    if (!info.businesses.some((b) => b.id === organizationId))
      return fail(400, { message: "Vyberte fakturační profil." });
    const missing = missingReadScope(scopes);
    if (missing?.read === "supplier:read")
      return fail(400, { message: "Pro úpravy fakturačního profilu je potřeba i jeho čtení." });
    if (missing)
      return fail(400, { message: "Pro úpravy je potřeba povolit také odpovídající čtení." });
    if (!scopes.some((scope) => scope !== "offline_access"))
      return fail(400, { message: "Vyberte alespoň jednu činnost." });
    try {
      const result = await approveIntegration(services().db, actor, organizationId, scopes, () =>
        authRequest(event, "oauth2/consent", {
          accept: true,
          oauth_query: query,
          scope: scopes.join(" "),
        })
      );
      return continueOAuth(result);
    } catch (cause) {
      if (cause instanceof OperationError)
        return fail(403, { message: "Tato oprávnění nemůžete pro vybraný profil udělit." });
      throw cause;
    }
  },
};
