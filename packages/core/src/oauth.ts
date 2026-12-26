import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mcp } from "@better-auth/mcp";
import type { OAuthClaimExtensionInput } from "@better-auth/oauth-provider";
import { APIError } from "better-auth/api";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  integrationGrant,
  member,
  oauthClient,
  oauthConsent,
  operationEvent,
  type Database,
} from "@cinkbot/db";
import { isLocalOrigin, mcpRegistrationEnabled } from "./mcp-registration.ts";
import {
  activeGrant,
  businessInput,
  defineOperation,
  delegatedPermissions,
  execute,
  id,
  OperationError,
  role,
  type Actor,
  type Transaction,
} from "./operations.ts";

export const accessTokenMinutes = 15;
export const oauthScopes = [
  "directory:read",
  "directory:write",
  "dashboard:read",
  "supplier:read",
  "supplier:write",
  "invoice:read",
  "invoice:emails:read",
  "invoice:payments:read",
  "invoice:payments:write",
  "invoice:locks:write",
  "invoice:notes:read",
  "invoice:notes:write",
  "invoice:write",
  "invoice:corrections:write",
  "invoice:credits:write",
  "invoice:recurring:write",
  "invoice:send",
  "invoice:remind",
  "offline_access",
] as const;

// A consent form chooses its own profile. Simultaneous flows in two tabs must
// never inherit a mutable session default or a different request's selection.
const selection = new AsyncLocalStorage<{ userId: string; grantId: string }>();

function invalidGrant(): never {
  throw new APIError("BAD_REQUEST", { error: "invalid_grant" });
}

export function oauthProvider(db: Database, origin: string) {
  async function check(userId: string, clientId: string, grantId: string, scopes: string[]) {
    const grant = await activeGrant(db, userId, clientId, grantId);
    const current = role.safeParse(grant?.role);
    if (!grant || !current.success) invalidGrant();
    const available: string[] = [...delegatedPermissions(current.data), "offline_access"];
    if (
      !scopes.some((scope) => scope !== "offline_access") ||
      !scopes.every((scope) => grant.scopes.includes(scope) && available.includes(scope))
    )
      invalidGrant();
    return grant.organizationId;
  }
  async function issue(input: OAuthClaimExtensionInput) {
    if (!input.user || !input.referenceId) invalidGrant();
    const organizationId = await check(
      input.user.id,
      input.client.clientId,
      input.referenceId,
      input.scopes
    );
    return { cinkbot_grant: input.referenceId, cinkbot_profile: organizationId };
  }
  const register = mcpRegistrationEnabled(origin);
  const api = origin + "/api/v1";
  return mcp({
    resource: origin + "/mcp",
    resources: [api],
    // The MCP plugin always adds /mcp. Only local test and development clients
    // also get the REST resource. Hosted REST clients are provisioned separately.
    clientRegistrationDefaultResources: isLocalOrigin(origin) ? [api] : [],
    loginPage: "/connect/login",
    consentPage: "/connect",
    scopes: [...oauthScopes],
    grantTypes: ["authorization_code", "refresh_token"],
    accessTokenExpiresIn: accessTokenMinutes * 60,
    allowDynamicClientRegistration: register,
    allowUnauthenticatedClientRegistration: register,
    clientRegistrationDefaultApplicationType: "infer",
    clientRegistrationRequirePKCE: true,
    clientPrivileges: () => false,
    postLogin: {
      page: "/connect",
      shouldRedirect: () => false,
      consentReferenceId: ({ user }) => {
        const chosen = selection.getStore();
        if (chosen && chosen.userId !== user.id) invalidGrant();
        return chosen?.grantId;
      },
    },
    // Validate before the provider persists credentials, including opaque token exchanges.
    async customTokenResponseFields({ grantType, verificationValue: code, user, scopes }) {
      if (grantType === "authorization_code") {
        if (!code?.referenceId || !user || user.id !== code.userId) invalidGrant();
        await check(user.id, code.query.client_id, code.referenceId, scopes);
      }
      return {};
    },
    extensions: [{ claims: { accessToken: issue } }],
  });
}

const prepareGrant = defineOperation({
  name: "approve_integration",
  description: "Bind authorization to the selected membership before issuing a code.",
  permission: "integration:manage",
  kind: "write",
  input: businessInput.extend({ scopes: z.array(z.enum(oauthScopes)).min(1) }),
  output: z.object({ id }),
  async run({ tx, actor, business }, { scopes }) {
    const allowed: string[] = [...delegatedPermissions(business.role), "offline_access"];
    if (!scopes.some((s) => s !== "offline_access") || !scopes.every((s) => allowed.includes(s))) {
      throw new OperationError("access_denied");
    }
    const [membership] = await tx
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, actor.userId), eq(member.organizationId, business.id)));
    const [grant] = await tx
      .insert(integrationGrant)
      .values({ id: randomUUID(), memberId: membership.id })
      .returning({ id: integrationGrant.id });
    return grant;
  },
});

export async function approveIntegration(
  db: Database,
  actor: Actor,
  organizationId: string,
  scopes: string[],
  consent: () => Promise<Response>
) {
  const grant = await execute(db, actor, prepareGrant, { organizationId, scopes });
  try {
    return await selection.run({ userId: actor.userId, grantId: grant.id }, consent);
  } finally {
    // Drop a pending selection if the provider rejected or interrupted consent.
    await db
      .delete(integrationGrant)
      .where(
        and(
          eq(integrationGrant.id, grant.id),
          sql`not exists (select 1 from ${oauthConsent} where ${oauthConsent.referenceId} = ${grant.id})`
        )
      );
  }
}

function ownGrants(tx: Transaction, userId: string, organizationId: string, grantId?: string) {
  return tx
    .select({
      id: integrationGrant.id,
      version: integrationGrant.version,
      enabledScopes: integrationGrant.enabledScopes,
      clientId: oauthClient.clientId,
      name: oauthClient.name,
      disabled: oauthClient.disabled,
      scopes: oauthConsent.scopes,
      resources: oauthConsent.resources,
      createdAt: oauthConsent.createdAt,
      // Only a completed client operation counts, not a settings edit or a token refresh.
      lastUsedAt: sql`(select max(${operationEvent.createdAt}) from ${operationEvent}
        where ${operationEvent.grantId} = ${integrationGrant.id}
        and ${operationEvent.clientId} is not null)`.mapWith(operationEvent.createdAt),
    })
    .from(integrationGrant)
    .innerJoin(member, eq(integrationGrant.memberId, member.id))
    .innerJoin(oauthConsent, eq(oauthConsent.referenceId, integrationGrant.id))
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(
      and(
        eq(member.userId, userId),
        eq(member.organizationId, organizationId),
        eq(oauthConsent.userId, userId),
        grantId ? eq(integrationGrant.id, grantId) : undefined
      )
    );
}

export const listGrants = defineOperation({
  name: "list_integrations",
  description: "List the current member's connections for this profile.",
  permission: "integration:manage",
  kind: "read",
  input: businessInput,
  output: z.object({
    canWrite: z.boolean(),
    allowedScopes: z.array(z.string()),
    grants: z.array(
      z.object({
        id,
        version: z.int().positive(),
        name: z.string(),
        scopes: z.array(z.string()),
        disabled: z.boolean(),
        activeScopes: z.array(z.string()),
        createdAt: z.string(),
        lastUsedAt: z.string().nullable(),
        resource: z.string(),
      })
    ),
  }),
  async run({ tx, actor, business }) {
    const rows = await ownGrants(tx, actor.userId, business.id).orderBy(
      desc(oauthConsent.createdAt)
    );
    const allowed = new Set<string>([...delegatedPermissions(business.role), "offline_access"]);
    return {
      canWrite: allowed.has("directory:write"),
      allowedScopes: [...allowed],
      grants: rows.map((row) => ({
        id: row.id,
        version: row.version,
        name: row.name || row.clientId,
        scopes: row.scopes,
        disabled: row.disabled === true,
        activeScopes: row.disabled
          ? []
          : row.scopes.filter(
              (scope) => allowed.has(scope) && (row.enabledScopes?.includes(scope) ?? true)
            ),
        createdAt: row.createdAt.toISOString(),
        lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
        resource: row.resources?.[0] ?? "",
      })),
    };
  },
});

export const updateGrant = defineOperation({
  name: "update_integration_permissions",
  description: "Restrict or restore operations within the original OAuth consent.",
  permission: "integration:manage",
  kind: "write",
  input: businessInput.extend({
    grantId: id,
    version: z.int().positive(),
    scopes: z.array(z.string().min(1).max(64)).min(1).max(oauthScopes.length),
  }),
  output: z.object({ id, version: z.int().positive() }),
  async run({ tx, actor, business }, { grantId, version, scopes }) {
    const [grant] = await ownGrants(tx, actor.userId, business.id, grantId).for("share");
    if (!grant) throw new OperationError("not_found");
    if (grant.disabled) throw new OperationError("access_denied");
    if (grant.version !== version) throw new OperationError("conflict");
    const editable = new Set<string>(delegatedPermissions(business.role));
    if (!scopes.every((scope) => editable.has(scope) && grant.scopes.includes(scope)))
      throw new OperationError("access_denied");
    if (
      new Set(scopes).size !== scopes.length ||
      (scopes.includes("supplier:write") && !scopes.includes("supplier:read"))
    )
      throw new OperationError("invalid_input");

    // Keep offline_access and settings currently unavailable to this role.
    // The provider must still see the original consent during token rotation.
    const enabledScopes = grant.scopes.filter((scope) =>
      editable.has(scope) ? scopes.includes(scope) : (grant.enabledScopes?.includes(scope) ?? true)
    );
    const [updated] = await tx
      .update(integrationGrant)
      .set({ enabledScopes, version: version + 1 })
      .where(and(eq(integrationGrant.id, grantId), eq(integrationGrant.version, version)))
      .returning({ id: integrationGrant.id, version: integrationGrant.version });
    if (!updated) throw new OperationError("conflict");
    return updated;
  },
});

export const revokeGrant = defineOperation({
  name: "revoke_integration",
  description: "Revoke a connection and its tokens for the current member.",
  permission: "integration:manage",
  kind: "write",
  input: businessInput.extend({ grantId: id }),
  output: z.object({ revoked: z.literal(true) }),
  async run({ tx, actor, business }, { grantId }) {
    const ownMembership = tx
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, actor.userId), eq(member.organizationId, business.id)));
    const [grant] = await tx
      .delete(integrationGrant)
      .where(
        and(eq(integrationGrant.id, grantId), inArray(integrationGrant.memberId, ownMembership))
      )
      .returning({ id: integrationGrant.id });
    if (!grant) throw new OperationError("not_found");
    return { revoked: true as const };
  },
});
