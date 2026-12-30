import { isDeepStrictEqual } from "node:util";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { z } from "zod";
import {
  approvalRequest as requests,
  operationEvent,
  organization,
  type Database,
} from "@cinkbot/db";
import { type Auth } from "./auth.ts";
import {
  businessInput,
  defineOperation,
  execute,
  OperationError,
  type OperationContext,
  type Actor,
} from "./operations.ts";
import {
  accountUpdate,
  bankChange,
  describeChange,
  invitationReference,
  proposedChange,
  securityChange,
  teamChange,
  type Proposal,
} from "./access-proposals.ts";
import { listGrants, revokeGrant, updateGrant } from "./oauth.ts";
import { readTeam, cancelInvitation } from "./business.ts";
import { changeMembership, inviteMember } from "./membership.ts";
import { changeBankConnection } from "./bank-connections.ts";
import { updateSupplierSettings } from "./supplier-operations.ts";

type Area = Proposal["area"];
const key = businessInput.extend({ id: z.uuid() });
const receipt = z.strictObject({
  id: z.uuid(),
  expiresAt: z.iso.datetime(),
  status: z.enum(["pending", "approved", "rejected", "expired"]),
});
const requestResult = receipt.extend({ approvalUrl: z.url() });
const requestDescription =
  " Creates a 15-minute proposal only. Show approvalUrl to the user. They must review and confirm inside Cinkbot. Never ask for a password or submit the confirmation for them.";

async function createRequest(context: OperationContext, proposal: Proposal) {
  const { tx, actor, memberId, business } = context;
  const { area } = proposal;
  const details = await describeChange(context, proposal);
  const grantId = "oauth" in actor ? actor.oauth.grantId : null;
  const source = grantId
    ? (await listGrants.run(context, { organizationId: business.id })).grants.find(
        (g) => g.id === grantId
      )
    : null;
  if (grantId && !source) throw new OperationError("access_denied");
  const [profile] = await tx
    .select({ slug: organization.slug })
    .from(organization)
    .where(eq(organization.id, business.id));
  const now = new Date();
  const outstanding = await tx.$count(
    requests,
    and(
      eq(requests.memberId, memberId),
      eq(requests.status, "pending"),
      gt(requests.expiresAt, now)
    )
  );
  if (outstanding >= 20) throw new OperationError("rate_limited");
  const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);
  const [row] = await tx
    .insert(requests)
    .values({
      area,
      memberId,
      grantId,
      grantVersion: source?.version,
      sessionId: "sessionId" in actor ? actor.sessionId : null,
      proposal: { ...proposal, details },
      expiresAt,
    })
    .returning({ id: requests.id });
  const approvalUrl = new URL(
    "/p/" + encodeURIComponent(profile.slug) + "/potvrzeni/" + row.id,
    process.env.BETTER_AUTH_URL!
  ).href;
  return {
    id: row.id,
    status: "pending" as const,
    approvalUrl,
    expiresAt: expiresAt.toISOString(),
  };
}

export const requestBankChange = defineOperation({
  name: "request_bank_change",
  description:
    "Propose invoice bank accounts (full additional list when supplied) or bank mail changes as owner. Use read_bank_settings first." +
    requestDescription,
  kind: "write",
  permission: "bank:write",
  additionalPermissions: ["bank:read"],
  input: businessInput.extend({ change: bankChange }),
  output: requestResult,
  run: (ctx, { change }) => createRequest(ctx, { area: "bank", change }),
});
export const requestTeamChange = defineOperation({
  name: "request_team_change",
  description:
    "Propose inviting a clerk or accountant, cancelling an invitation, changing a non-owner role or removing a member. Approval of an invite sends mail." +
    requestDescription,
  kind: "write",
  permission: "team:write",
  additionalPermissions: ["team:read"],
  input: businessInput.extend({ change: teamChange }),
  output: requestResult,
  run: (ctx, { change }) => createRequest(ctx, { area: "team", change }),
});
export const requestSecurityChange = defineOperation({
  name: "request_security_change",
  description:
    "Propose revoking one of your profile connections or replacing its enabled permissions within its original consent. Use read_security first. Cannot add new permissions." +
    requestDescription,
  kind: "write",
  permission: "security:write",
  additionalPermissions: ["security:read"],
  input: businessInput.extend({ change: securityChange }),
  output: requestResult,
  run: (ctx, { change }) => createRequest(ctx, { area: "security", change }),
});

function status(area: Area) {
  return defineOperation({
    name: "read_" + area + "_change",
    description: "Check the status of a " + area + " proposal from this connection.",
    kind: "read",
    permission: `${area}:read`,
    input: key,
    output: receipt,
    async run({ tx, memberId, actor }, { id }) {
      const [row] = await tx
        .select({ status: requests.status, expiresAt: requests.expiresAt })
        .from(requests)
        .where(
          and(
            eq(requests.memberId, memberId),
            eq(requests.id, id),
            eq(requests.area, area),
            "oauth" in actor
              ? eq(requests.grantId, actor.oauth.grantId)
              : eq(requests.sessionId, actor.sessionId)
          )
        );
      if (!row) throw new OperationError("not_found");
      return {
        id,
        status: receipt.shape.status.parse(
          row.status === "pending" && row.expiresAt <= new Date() ? "expired" : row.status
        ),
        expiresAt: row.expiresAt.toISOString(),
      };
    },
  });
}
export const readBankChange = status("bank");
export const readTeamChange = status("team");
export const readSecurityChange = status("security");

export async function pruneApprovals(db: Database) {
  await db
    .update(requests)
    .set({ status: "expired", proposal: null })
    .where(and(eq(requests.status, "pending"), lt(requests.expiresAt, new Date())));
  await db.delete(requests).where(lt(requests.expiresAt, new Date(Date.now() - 86400000)));
}

async function current(ctx: OperationContext, id: string) {
  const { tx, actor, business, memberId, permissions } = ctx;
  if ("oauth" in actor || actor.surface === "webmcp") throw new OperationError("access_denied");
  const [row] = await tx
    .select()
    .from(requests)
    .where(and(eq(requests.id, id), eq(requests.memberId, memberId)));
  if (!row || row.status !== "pending" || row.expiresAt <= new Date())
    throw new OperationError("not_found");
  const raw = z
    .object({ details: z.unknown(), area: z.string(), change: z.unknown() })
    .parse(row.proposal);
  const proposal = proposedChange.parse({ area: raw.area, change: raw.change });
  const { area } = proposal;
  if (area !== row.area || !permissions.includes(`${area}:write`))
    throw new OperationError("access_denied");
  let source = "WebMCP";
  if (row.grantId) {
    const grants = await listGrants.run(ctx, { organizationId: business.id });
    const origin = grants.grants.find((g) => g.id === row.grantId);
    if (
      !origin ||
      origin.version !== row.grantVersion ||
      !origin.activeScopes.includes(area + ":write") ||
      !origin.activeScopes.includes(area + ":read")
    )
      throw new OperationError("access_denied");
    source = origin.name;
  } else if (row.sessionId !== actor.sessionId) throw new OperationError("access_denied");
  const details = await describeChange(ctx, proposal);
  if (!isDeepStrictEqual(details, raw.details)) throw new OperationError("conflict");
  return { source, expiresAt: row.expiresAt.toISOString(), proposal, details };
}

// Deliberately absent from the REST/MCP registry. The review and the final
// action use a signed-in membership, never a bearer token from the proposing app.
export const reviewRequest = defineOperation({
  name: "review_access_request",
  kind: "read",
  permission: "business:read",
  description: "Review a proposal addressed to this signed-in member.",
  input: key,
  output: z.object({
    source: z.string(),
    expiresAt: z.string(),
    details: z.custom<Awaited<ReturnType<typeof describeChange>>>(),
  }),
  run: (ctx, { id }) => current(ctx, id),
});

const reserveAttempt = defineOperation({
  name: "verify_access_request",
  kind: "write",
  permission: "business:read",
  description: "Limit password checks for sensitive actions before reauthentication.",
  input: key,
  output: z.object({ id: z.uuid() }),
  async run(ctx, { id }) {
    await current(ctx, id);
    // Serialize attempts across profiles and concurrent browser tabs.
    await ctx.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${ctx.actor.userId}, 0))`
    );
    const count = await ctx.tx.$count(
      operationEvent,
      and(
        eq(operationEvent.userId, ctx.actor.userId),
        eq(operationEvent.operation, "verify_access_request"),
        gt(operationEvent.createdAt, new Date(Date.now() - 300000))
      )
    );
    if (count >= 5) throw new OperationError("rate_limited");
    return { id };
  },
});

const decision = key.extend({ approve: z.boolean() });
const invitation = z.object({
  email: z.string(),
  role: z.enum(["clerk", "accountant"]),
  name: z.string(),
  invite: z.string(),
});
export async function decideRequest(
  db: Database,
  actor: Actor,
  auth: Auth,
  headers: Headers,
  raw: z.input<typeof decision>,
  password: string
) {
  const input = decision.parse(raw);
  if ("oauth" in actor || actor.surface === "webmcp") throw new OperationError("access_denied");
  const identity = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
  if (!identity || identity.session.id !== actor.sessionId || identity.user.id !== actor.userId)
    throw new OperationError("access_denied");
  if (input.approve) {
    if (!password || password.length > 128) throw new OperationError("access_denied");
    await execute(db, actor, reserveAttempt, {
      organizationId: input.organizationId,
      id: input.id,
    });
    const verified = await auth.api
      .verifyPassword({ headers, body: { password } })
      .catch(() => null);
    if (!verified?.status) throw new OperationError("access_denied");
  }
  const apply = defineOperation({
    name: input.approve ? "approve_access_request" : "reject_access_request",
    kind: "write",
    permission: "business:read",
    description: "Apply one reviewed request or discard it.",
    input: decision,
    output: z.object({ id: z.uuid(), invitation: invitation.optional() }),
    async run(ctx, { organizationId, id, approve }) {
      const { tx } = ctx;
      const { proposal } = await current(ctx, id);
      const [closed] = await tx
        .update(requests)
        .set({ status: approve ? "approved" : "rejected", proposal: null })
        .where(
          and(
            eq(requests.id, id),
            eq(requests.memberId, ctx.memberId),
            eq(requests.status, "pending"),
            gt(requests.expiresAt, new Date())
          )
        )
        .returning({ id: requests.id });
      if (!closed) throw new OperationError("conflict");
      if (!approve) return { id };
      if (proposal.area === "bank") {
        const c = proposal.change;
        if (c.action === "accounts") {
          const { after } = await accountUpdate(ctx, c);
          await execute(tx, actor, updateSupplierSettings, after);
        } else await execute(tx, actor, changeBankConnection, { organizationId, ...c });
      } else if (proposal.area === "security") {
        const c = proposal.change;
        const { grantId, version } = c;
        if (c.action === "revoke")
          await execute(tx, actor, revokeGrant, { organizationId, grantId });
        else
          await execute(tx, actor, updateGrant, {
            organizationId,
            grantId,
            version,
            scopes: c.scopes,
          });
      } else {
        const c = proposal.change;
        if (c.action === "invite") {
          const { invite } = await execute(tx, actor, inviteMember(auth, headers), {
            organizationId,
            email: c.email,
            role: c.role,
          });
          return {
            id,
            invitation: { email: c.email, role: c.role, name: ctx.business.name, invite },
          };
        }
        if (c.action === "cancel") {
          const { invitations } = await readTeam.run(ctx, { organizationId });
          const target = invitations.find(
            (item) => invitationReference(item.id) === c.invitationId
          );
          if (!target) throw new OperationError("conflict");
          await execute(tx, actor, cancelInvitation, { organizationId, invitationId: target.id });
        } else
          await execute(
            tx,
            actor,
            changeMembership(auth, headers, c.action === "role" ? c.role : null),
            { organizationId, memberId: c.memberId }
          );
      }
      return { id };
    },
  });
  return execute(db, actor, apply, input);
}
