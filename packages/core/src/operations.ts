import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { and, eq, exists, gt, ne, or, isNull, sql } from "drizzle-orm";
import {
  member,
  organization,
  session,
  oauthClient,
  oauthConsent,
  integrationGrant,
  operationEvent,
  type Database,
} from "@cinkbot/db";
import { z } from "zod";

export const role = z.enum(["owner", "clerk", "accountant"]);
export const id = z.string().min(1).max(128);
export const businessInput = z.strictObject({ organizationId: id });
export const profile = z.object({ id, name: z.string(), role });
export type OAuthActor = {
  userId: string;
  surface: "mcp" | "rest";
  oauth: {
    organizationId: string;
    clientId: string;
    grantId: string;
    scopes: string[];
    expiresAt: number;
  };
};
export type Actor = OAuthActor | { userId: string; sessionId: string; surface?: "ui" | "webmcp" };
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type OperationContext = {
  tx: Transaction;
  actor: Actor;
  permissions: readonly Permission[];
  memberId: string;
  business: z.output<typeof profile>;
  // Batches report the records actually changed, including when some rows were skipped.
  auditRecordIds?: string[];
  membershipChange?: typeof operationEvent.$inferInsert.membershipChange;
};

export class OperationError extends Error {
  readonly code:
    "invalid_input" | "access_denied" | "conflict" | "duplicate" | "not_found" | "rate_limited";
  readonly issues?: { field: string; code: string }[];
  constructor(code: OperationError["code"], issues?: OperationError["issues"]) {
    super(code);
    this.code = code;
    this.issues = issues;
  }
}

export type Permission =
  | "business:read"
  | "team:manage"
  | "supplier:manage"
  | "settings:read"
  | "settings:write"
  | "preferences:read"
  | "preferences:write"
  | "team:read"
  | "team:write"
  | "bank:read"
  | "bank:write"
  | "security:read"
  | "security:write"
  | "supplier:read"
  | "supplier:write"
  | "bank:manage"
  | "integration:manage"
  | "directory:read"
  | "directory:write"
  | "dashboard:read"
  | "notifications:read"
  | "invoice:read"
  | "invoice:emails:read"
  | "invoice:payments:read"
  | "invoice:payments:write"
  | "invoice:locks:write"
  | "invoice:notes:read"
  | "invoice:notes:write"
  | "invoice:write"
  | "invoice:corrections:write"
  | "invoice:credits:write"
  | "invoice:recurring:write"
  | "invoice:send"
  | "invoice:remind";
export function directoryPermissions(current: z.output<typeof role>): Permission[] {
  return current === "accountant" ? ["directory:read"] : ["directory:read", "directory:write"];
}

export function delegatedPermissions(current: z.output<typeof role>): Permission[] {
  return [
    ...directoryPermissions(current),
    ...(current === "owner"
      ? ([
          "supplier:read",
          "supplier:write",
          "settings:read",
          "settings:write",
          "team:read",
          "team:write",
          "bank:read",
          "bank:write",
        ] as const)
      : []),
    "preferences:read",
    "preferences:write",
    "security:read",
    "security:write",
    "dashboard:read",
    "notifications:read",
    "invoice:read",
    "invoice:emails:read",
    "invoice:payments:read",
    "invoice:notes:read",
    "invoice:notes:write",
    ...(current === "clerk" ? [] : (["invoice:locks:write"] as const)),
    ...(current === "accountant"
      ? []
      : ([
          "invoice:write",
          "invoice:corrections:write",
          "invoice:credits:write",
          "invoice:recurring:write",
          "invoice:send",
          "invoice:remind",
          "invoice:payments:write",
        ] as const)),
  ];
}

type Operation<I extends z.ZodType<{ organizationId: string }>, O extends z.ZodType> = {
  name: string;
  description: string;
  permission: Permission;
  additionalPermissions?: readonly Permission[];
  kind: "read" | "write";
  input: I;
  output: O;
  run(context: OperationContext, input: z.output<I>): Promise<z.input<O>>;
};

type StagedOperation<
  I extends z.ZodType<{ organizationId: string }>,
  O extends z.ZodType,
> = Operation<I, O> & {
  // For immutable uploads and previews. Resolve the new references outside both
  // transactions. The returned write must repeat all checks under the lock.
  stage(input: z.output<I>):
    | {
        check(context: OperationContext): Promise<void>;
        prepare(): Promise<Operation<I, O>["run"]>;
      }
    | undefined;
};

// Public registry reads receive validated input, never a transaction or user credentials.
type PublicLookup<I extends z.ZodType<{ organizationId: string }>, O extends z.ZodType> = Omit<
  Operation<I, O>,
  "kind" | "run"
> & {
  kind: "read";
  fetchPublic(input: z.output<I>): Promise<z.input<O>>;
};

export function canExecute(
  permissions: readonly Permission[],
  operation: { permission: Permission; additionalPermissions?: readonly Permission[] }
) {
  return (
    permissions.includes(operation.permission) &&
    (operation.additionalPermissions ?? []).every((permission) => permissions.includes(permission))
  );
}

export function defineOperation<
  I extends z.ZodType<{ organizationId: string }>,
  O extends z.ZodType,
>(operation: StagedOperation<I, O>): StagedOperation<I, O>;
export function defineOperation<
  I extends z.ZodType<{ organizationId: string }>,
  O extends z.ZodType,
>(operation: Operation<I, O>): Operation<I, O>;
export function defineOperation<
  I extends z.ZodType<{ organizationId: string }>,
  O extends z.ZodType,
>(operation: PublicLookup<I, O>): PublicLookup<I, O>;
export function defineOperation<T>(operation: T) {
  return operation;
}

// PostgreSQL row locks can generate WAL even for SELECT. A read-only snapshot
// keeps authorization and the returned data consistent without a commit flush.
const readSnapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
type AccessMode = "snapshot" | "share" | "no key update";

// Check the same grant during token issuance, discovery and execution. Reconnecting
// always creates a fresh reference, so it cannot re-enable an earlier code or token.
export async function activeGrant(
  db: Database | Transaction,
  userId: string,
  clientId: string,
  grantId: string,
  mode: "snapshot" | "share" = "share"
) {
  const query = db
    .select({
      organizationId: member.organizationId,
      scopes: oauthConsent.scopes,
      enabledScopes: integrationGrant.enabledScopes,
      role: member.role,
    })
    .from(integrationGrant)
    .innerJoin(member, eq(member.id, integrationGrant.memberId))
    .innerJoin(oauthConsent, eq(oauthConsent.referenceId, integrationGrant.id))
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(
      and(
        eq(integrationGrant.id, grantId),
        eq(member.userId, userId),
        eq(oauthConsent.userId, userId),
        eq(oauthClient.clientId, clientId),
        or(isNull(oauthClient.disabled), ne(oauthClient.disabled, true))
      )
    );
  const [row] = await (mode === "snapshot" ? query : query.for("share"));
  return row;
}

const grantMembership = z.object({ organizationId: id, role });

async function grantPermissions(
  db: Database | Transaction,
  actor: OAuthActor,
  organizationId: string,
  mode: "snapshot" | "share"
) {
  const { oauth } = actor;
  const grant = await activeGrant(db, actor.userId, oauth.clientId, oauth.grantId, mode);
  const membership = grantMembership.safeParse(grant);
  if (
    !grant ||
    !membership.success ||
    grant.organizationId !== organizationId ||
    oauth.organizationId !== organizationId ||
    oauth.expiresAt <= Date.now() / 1000
  )
    throw new OperationError("access_denied");
  // A connection can restrict the original consent without mutating OAuth
  // scopes or interrupting refresh. A narrower token stays narrow as well.
  const permissions = delegatedPermissions(membership.data.role).filter(
    (p) =>
      grant.scopes.includes(p) &&
      oauth.scopes.includes(p) &&
      (grant.enabledScopes === null || grant.enabledScopes.includes(p))
  );
  if (!permissions.length) throw new OperationError("access_denied");
  return permissions;
}

async function authorize(
  tx: Database | Transaction,
  actor: Actor,
  organizationId: string,
  mode: AccessMode
) {
  const fields = {
    id: organization.id,
    name: organization.name,
    role: member.role,
    memberId: member.id,
  };
  const lookup = tx
    .select(fields)
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId));
  const membership = and(
    eq(member.userId, actor.userId),
    eq(member.organizationId, organizationId)
  );
  function authorizedMember() {
    if ("oauth" in actor) return lookup.where(membership);
    const validSession = and(
      eq(session.id, actor.sessionId),
      gt(session.expiresAt, sql`now() at time zone 'UTC'`)
    );
    if (mode !== "no key update") {
      return lookup
        .innerJoin(session, eq(session.userId, member.userId))
        .where(and(membership, validSession));
    }
    // A write must block session revocation, but should not serialize writes
    // to other profiles using the same session. Lock it separately for share.
    const activeSession = tx
      .select({ id: session.id })
      .from(session)
      .where(and(eq(session.userId, actor.userId), validSession))
      .for("share");
    return lookup.where(and(membership, exists(activeSession)));
  }
  const query = authorizedMember();
  // Take profile write locks up front. Concurrent renames must not both upgrade a shared lock.
  const [row] = await (mode === "snapshot" ? query : query.for(mode));

  const business = profile.safeParse(row);
  if (!row || !business.success) throw new OperationError("access_denied");
  if ("oauth" in actor) {
    const permissions = await grantPermissions(
      tx,
      actor,
      organizationId,
      mode === "snapshot" ? "snapshot" : "share"
    );
    return { business: business.data, memberId: row.memberId, permissions };
  }
  const permissions = delegatedPermissions(business.data.role);
  if (actor.surface !== "webmcp") {
    permissions.push("business:read", "integration:manage");
    if (business.data.role === "owner")
      permissions.push("team:manage", "supplier:manage", "bank:manage");
  }
  return { business: business.data, memberId: row.memberId, permissions };
}

export async function listPermissions(db: Database, actor: Actor, organizationId: string) {
  // Discovery needs only one statement snapshot. The grant joins its current
  // membership. Execution still locks and rechecks access inside its transaction.
  if ("oauth" in actor) return grantPermissions(db, actor, organizationId, "snapshot");
  return (await authorize(db, actor, organizationId, "snapshot")).permissions;
}

const resultRecord = z.object({ id });
const inputRecord = z.object({ id: z.uuid().toLowerCase() });

// Only the authentication adapter supplies the actor. A selected company is never proof of access.
export async function execute<I extends z.ZodType<{ organizationId: string }>, O extends z.ZodType>(
  db: Database | Transaction,
  actor: Actor,
  operation: Operation<I, O> | PublicLookup<I, O> | StagedOperation<I, O>,
  raw: unknown
): Promise<z.output<O>> {
  if (process.env.CINKBOT_LOG_OPERATIONS !== "1") return perform(db, actor, operation, raw);
  const start = performance.now();
  let outcome: "ok" | "unavailable" | OperationError["code"] = "ok";
  try {
    return await perform(db, actor, operation, raw);
  } catch (cause) {
    outcome = cause instanceof OperationError ? cause.code : "unavailable";
    throw cause;
  } finally {
    // Transport status alone misses MCP errors. Keep request data, error
    // messages and identifiers out of logs even when input validation fails.
    console.info(
      JSON.stringify({
        message: "Operation",
        operation: operation.name,
        surface: actor.surface ?? "ui",
        outcome,
        durationMs: Math.round(performance.now() - start),
      })
    );
  }
}

async function perform<I extends z.ZodType<{ organizationId: string }>, O extends z.ZodType>(
  db: Database | Transaction,
  actor: Actor,
  operation: Operation<I, O> | PublicLookup<I, O> | StagedOperation<I, O>,
  raw: unknown
): Promise<z.output<O>> {
  const input = operation.input.safeParse(raw);
  if (!input.success) {
    // Let API clients correct the offending fields without echoing invoice or contact values.
    const issues =
      actor.surface === "mcp" || actor.surface === "webmcp" || actor.surface === "rest"
        ? input.error.issues.slice(0, 5).map(({ path, code }) => ({
            field: path.join(".").slice(0, 128) || "arguments",
            code,
          }))
        : undefined;
    throw new OperationError("invalid_input", issues);
  }

  let fetched: z.input<O> | undefined;
  let staged: Operation<I, O>["run"] | undefined;
  if ("fetchPublic" in operation) {
    // A nested transaction is only a savepoint. Its caller would still hold the locks.
    if (!("$client" in db))
      throw new Error("Public lookups require a database outside a transaction.");
    const permissions = await listPermissions(db, actor, input.data.organizationId);
    if (!canExecute(permissions, operation)) throw new OperationError("access_denied");
    fetched = await operation.fetchPublic(input.data);
  } else if ("stage" in operation) {
    const uploads = operation.stage(input.data);
    if (uploads) {
      if (!("$client" in db)) throw new Error("Uploads require a database outside a transaction.");
      await db.transaction(async (tx) => {
        const { business, memberId, permissions } = await authorize(
          tx,
          actor,
          input.data.organizationId,
          "snapshot"
        );
        if (!canExecute(permissions, operation)) throw new OperationError("access_denied");
        await uploads.check({ tx, actor, business, memberId, permissions });
      }, readSnapshot);
      staged = await uploads.prepare();
    }
  }

  const surface = actor.surface ?? "ui";
  const audit = operation.kind === "write" || surface !== "ui";
  // Audited calls write events. A nested savepoint inherits its outer transaction's isolation.
  const snapshot = !audit && "$client" in db;
  const mode = operation.kind === "write" ? "no key update" : snapshot ? "snapshot" : "share";
  const started = performance.now();
  let began = started;
  let authorized = started;
  let performed = started;
  let audited = started;
  let loopActive = 0;
  // Recheck the session, membership and grant after network I/O, before returning or auditing.
  const run = async (tx: Transaction) => {
    began = performance.now();
    const { business, memberId, permissions } = await authorize(
      tx,
      actor,
      input.data.organizationId,
      mode
    );
    if (!canExecute(permissions, operation)) throw new OperationError("access_denied");
    authorized = performance.now();
    const context: OperationContext = { tx, actor, business, memberId, permissions };
    const result = operation.output.parse(
      "fetchPublic" in operation ? fetched : await (staged ?? operation.run)(context, input.data)
    );
    if (audit) {
      performed = performance.now();
      const record = resultRecord.safeParse(result).data?.id;
      const grant = "oauth" in actor ? actor.oauth : null;
      const connection =
        operation.permission === "integration:manage"
          ? (record ?? z.object({ grantId: id }).safeParse(input.data).data?.grantId)
          : undefined;
      // A payment or delivery has its own ID. Details and histories instead identify
      // the document in the input. Preserve a single event even for a no-op batch.
      const records = context.auditRecordIds?.length
        ? context.auditRecordIds
        : [record ?? connection ?? inputRecord.safeParse(input.data).data?.id];
      const batchId = context.auditRecordIds ? randomUUID() : undefined;
      await tx.insert(operationEvent).values(
        records.map((recordId) => ({
          id: randomUUID(),
          userId: actor.userId,
          organizationId: business.id,
          surface,
          clientId: grant?.clientId,
          grantId: grant?.grantId ?? connection,
          operation: operation.name,
          recordId,
          batchId,
          membershipChange: context.membershipChange,
        }))
      );
      audited = performance.now();
      if ("$client" in db) loopActive = performance.eventLoopUtilization().active;
    }
    return result;
  };
  const result = await db.transaction(run, snapshot ? readSnapshot : undefined);
  const finished = performance.now();
  // A nested savepoint can't measure the outer commit. The final interval
  // includes the driver round trip and pool release as well as the WAL flush.
  if (audit && "$client" in db && finished - started >= 500) {
    // Keep each event on one line for Railway. Only fixed labels and durations.
    console.warn(
      JSON.stringify({
        message: "Slow audited transaction",
        operation: operation.name,
        surface,
        totalMs: Math.round(finished - started),
        poolAndBeginMs: Math.round(began - started),
        authorizationMs: Math.round(authorized - began),
        operationMs: Math.round(performed - authorized),
        auditMs: Math.round(audited - performed),
        commitAndReleaseMs: Math.round(finished - audited),
        // Overlaps commitAndReleaseMs. Includes other work on the same Node loop.
        commitLoopActiveMs: Math.round(performance.eventLoopUtilization().active - loopActive),
      })
    );
  }
  return result;
}
