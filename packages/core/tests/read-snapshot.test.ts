import { eq, sql } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { member, operationEvent, organization, session } from "@cinkbot/db";
import { businessInput, defineOperation, execute, listPermissions } from "../src/operations.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const inspectRead = defineOperation({
  name: "inspect_read",
  description: "Inspect the transaction after authorization.",
  permission: "directory:read",
  kind: "read",
  input: businessInput,
  output: z.object({ readOnly: z.string(), isolation: z.string(), assigned: z.boolean() }),
  async run({ tx }) {
    const [state] = await tx
      .select({
        readOnly: sql<string>`current_setting('transaction_read_only')`,
        isolation: sql<string>`current_setting('transaction_isolation')`,
        assigned: sql<boolean>`pg_current_xact_id_if_assigned() is not null`,
      })
      .from(organization)
      .limit(1);
    return state!;
  },
});

it("keeps UI reads free of row locks and write transaction IDs", async () => {
  const { actor, organizationId } = await fixture();
  await expect(execute(db, actor, inspectRead, { organizationId })).resolves.toEqual({
    readOnly: "on",
    isolation: "repeatable read",
    assigned: false,
  });
});

it("shares the session across profile writes while blocking revocation and same-profile writes", async () => {
  const { actor, organizationId, other } = await fixture();
  const write = defineOperation({ ...inspectRead, name: "inspect_write", kind: "write" });
  await db.transaction(async (first) => {
    await execute(first, actor, write, { organizationId });
    await db.transaction(async (second) => {
      await second.execute(sql`set local lock_timeout = '1s'`);
      await execute(second, actor, write, { organizationId: other });
    });
    const locked = { cause: { code: "55P03" } };
    await expect(
      db
        .select()
        .from(session)
        .where(eq(session.id, actor.sessionId))
        .for("no key update", { noWait: true })
        .execute()
    ).rejects.toMatchObject(locked);
    await expect(
      db
        .select()
        .from(organization)
        .where(eq(organization.id, organizationId))
        .for("no key update", { noWait: true })
        .execute()
    ).rejects.toMatchObject(locked);
  });
});

it("discovers each caller's live permissions with one nonlocking SELECT", async () => {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const delegate = await delegateGrant(profile, ["directory:read"]);
  const queries = vi.spyOn(db.$client, "query");
  const transactions = vi.spyOn(db, "transaction");
  try {
    const ui = await listPermissions(db, actor, organizationId);
    expect(ui).toContain("team:manage");
    const web = await listPermissions(db, { ...actor, surface: "webmcp" }, organizationId);
    expect(web).toContain("directory:write");
    expect(web).not.toContain("team:manage");
    for (const surface of ["mcp", "rest"] as const) {
      expect(await listPermissions(db, { ...delegate, surface }, organizationId)).toEqual([
        "directory:read",
      ]);
    }
    expect(transactions).not.toHaveBeenCalled();
    expect(queries).toHaveBeenCalledTimes(4);
    for (const [command] of queries.mock.calls) {
      const statement =
        typeof command === "string" ? command : z.object({ text: z.string() }).parse(command).text;
      expect(statement).toMatch(/^select /i);
      expect(statement).not.toMatch(/\bfor (?:share|no key update|update|key share)\b/i);
    }
  } finally {
    queries.mockRestore();
    transactions.mockRestore();
  }
});

it("denies mismatched profiles, expired credentials and unsupported membership roles at discovery", async () => {
  const profile = await fixture();
  const { actor, organizationId, memberId, other } = profile;
  const delegate = await delegateGrant(profile, ["directory:read"]);
  const denied = { code: "access_denied" };
  await expect(listPermissions(db, delegate, other)).rejects.toMatchObject(denied);
  const wrongProfile = { ...delegate, oauth: { ...delegate.oauth, organizationId: other } };
  await expect(listPermissions(db, wrongProfile, other)).rejects.toMatchObject(denied);
  await expect(listPermissions(db, wrongProfile, organizationId)).rejects.toMatchObject(denied);
  const expired = { ...delegate, oauth: { ...delegate.oauth, expiresAt: 0 } };
  await expect(listPermissions(db, expired, organizationId)).rejects.toMatchObject(denied);
  await db
    .update(session)
    .set({ expiresAt: new Date(0) })
    .where(eq(session.id, actor.sessionId));
  await expect(listPermissions(db, actor, organizationId)).rejects.toMatchObject(denied);
  await db.update(member).set({ role: "unknown" }).where(eq(member.id, memberId));
  await expect(listPermissions(db, delegate, organizationId)).rejects.toMatchObject(denied);
});

it("reads permissions and profile data from one snapshot and rejects the next request after removal", async () => {
  const profile = await fixture();
  const { actor, organizationId, memberId } = profile;
  const delegate = await delegateGrant(profile, ["directory:read"]);
  const read = defineOperation({
    ...inspectRead,
    output: z.string(),
    async run({ tx }) {
      await db.transaction(async (writer) => {
        await writer.execute(sql`set local lock_timeout = '1s'`);
        await writer.delete(member).where(eq(member.id, memberId));
        await writer
          .update(organization)
          .set({ name: "Changed after removal" })
          .where(eq(organization.id, organizationId));
      });
      const [row] = await tx.select().from(organization).where(eq(organization.id, organizationId));
      return row!.name;
    },
  });
  expect(await listPermissions(db, delegate, organizationId)).toEqual(["directory:read"]);
  await expect(execute(db, actor, read, { organizationId })).resolves.toBe(organizationId);
  const denied = { code: "access_denied" };
  await expect(execute(db, actor, inspectRead, { organizationId })).rejects.toMatchObject(denied);
  await expect(listPermissions(db, delegate, organizationId)).rejects.toMatchObject(denied);
});

it("retains writable transactions and audit records for agent reads", async () => {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const delegate = await delegateGrant(profile, ["directory:read"]);
  for (const caller of [delegate, { ...actor, surface: "webmcp" as const }]) {
    await expect(execute(db, caller, inspectRead, { organizationId })).resolves.toMatchObject({
      readOnly: "off",
      assigned: true,
    });
  }
  const events = await db
    .select()
    .from(operationEvent)
    .where(eq(operationEvent.organizationId, organizationId));
  expect(events.map((event) => event.surface).sort()).toEqual(["mcp", "webmcp"]);
});
