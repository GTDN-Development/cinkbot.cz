import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { z } from "zod";
import { member, operationEvent, organization } from "@cinkbot/db";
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
