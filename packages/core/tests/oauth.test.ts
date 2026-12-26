import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { member, oauthClient, operationEvent } from "@cinkbot/db";
import { createCustomer, listCustomers } from "../src/directory-operations.ts";
import { listGrants, revokeGrant, updateGrant } from "../src/oauth.ts";
import { execute, listPermissions } from "../src/operations.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const denied = { code: "access_denied" };
const invalid = { code: "invalid_input" };
const missing = { code: "not_found" };

it("restricts live access for one connection and can restore it within the token and consent", async () => {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const scopes = ["directory:read", "directory:write", "offline_access"];
  const delegate = await delegateGrant(profile, scopes);
  const { grantId } = delegate.oauth;
  const other = await delegateGrant(profile, scopes);
  const getGrant = async () =>
    (await execute(db, actor, listGrants, { organizationId })).grants.find((g) => g.id === grantId);
  expect(await getGrant()).toMatchObject({
    version: 1,
    scopes,
    activeScopes: scopes,
    lastUsedAt: null,
  });
  const update = (version: number, scopes: string[]) =>
    execute(db, actor, updateGrant, { organizationId, grantId, version, scopes });
  expect(await update(1, ["directory:read"])).toEqual({ id: grantId, version: 2 });
  const reduced = ["directory:read", "offline_access"];
  expect(await getGrant()).toMatchObject({
    version: 2,
    scopes,
    activeScopes: reduced,
    lastUsedAt: null,
  });
  expect(await listPermissions(db, delegate, organizationId)).toEqual(["directory:read"]);
  expect(await listPermissions(db, other, organizationId)).toEqual(scopes.slice(0, 2));
  await expect(
    execute(db, delegate, createCustomer, { organizationId, name: "Blocked" })
  ).rejects.toMatchObject(denied);
  await execute(db, { ...delegate, surface: "rest" }, listCustomers, { organizationId });
  const events = await db.select().from(operationEvent).where(eq(operationEvent.grantId, grantId));
  expect(events).toHaveLength(2);
  expect(events).toContainEqual(
    expect.objectContaining({
      surface: "ui",
      recordId: grantId,
      operation: "update_integration_permissions",
    })
  );
  const lastUsedAt = events.find((e) => e.surface === "rest")!.createdAt.toISOString();
  expect(await getGrant()).toMatchObject({ lastUsedAt });
  expect(await update(2, scopes.slice(0, 2))).toEqual({ id: grantId, version: 3 });
  expect(await getGrant()).toMatchObject({ scopes, activeScopes: scopes, lastUsedAt });
  expect(await listPermissions(db, delegate, organizationId)).toEqual(scopes.slice(0, 2));
  const narrow = { ...delegate, oauth: { ...delegate.oauth, scopes: ["directory:read"] } };
  expect(await listPermissions(db, narrow, organizationId)).toEqual(["directory:read"]);
});

it("keeps exactly one concurrent edit and one audit event for the reviewed version", async () => {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const scopes = ["invoice:read", "directory:read"];
  const {
    oauth: { grantId },
  } = await delegateGrant(profile, scopes);
  const results = await Promise.allSettled(
    scopes.map((scope) =>
      execute(db, actor, updateGrant, { organizationId, grantId, version: 1, scopes: [scope] })
    )
  );
  expect(results.filter((result) => result.status === "rejected")).toMatchObject([
    { reason: { code: "conflict" } },
  ]);
  const winner = results.findIndex((result) => result.status === "fulfilled");
  const { grants } = await execute(db, actor, listGrants, { organizationId });
  expect(grants).toMatchObject([{ version: 2, activeScopes: [scopes[winner]], lastUsedAt: null }]);
  const events = await db.select().from(operationEvent).where(eq(operationEvent.grantId, grantId));
  expect(events).toHaveLength(1);
});

it("only lets the granting member edit this profile's live connection from a UI session", async () => {
  const profile = await fixture();
  const { actor, organizationId, other } = profile;
  const delegate = await delegateGrant(profile, ["directory:read", "invoice:read"]);
  const { grantId, clientId } = delegate.oauth;
  const input = { organizationId, grantId, version: 1, scopes: ["directory:read"] };
  const second = await fixture();
  await db.insert(member).values({
    id: randomUUID(),
    userId: second.actor.userId,
    organizationId,
    role: "owner",
    createdAt: new Date(),
  });
  await expect(execute(db, second.actor, updateGrant, input)).rejects.toMatchObject(missing);
  await expect(
    execute(db, actor, updateGrant, { ...input, organizationId: other })
  ).rejects.toMatchObject(missing);
  await expect(execute(db, delegate, updateGrant, input)).rejects.toMatchObject(denied);
  await expect(
    execute(db, { ...actor, surface: "webmcp" }, updateGrant, input)
  ).rejects.toMatchObject(denied);
  await db.update(oauthClient).set({ disabled: true }).where(eq(oauthClient.clientId, clientId));
  await expect(execute(db, actor, updateGrant, input)).rejects.toMatchObject(denied);
  await execute(db, actor, revokeGrant, { organizationId, grantId });
  await expect(execute(db, actor, updateGrant, input)).rejects.toMatchObject(missing);
});

it("preserves role-blocked settings while rejecting new permissions, invalid dependencies and background changes", async () => {
  const profile = await fixture();
  const { actor, organizationId, memberId } = profile;
  const scopes = ["directory:read", "supplier:read", "supplier:write", "invoice:read"];
  const delegate = await delegateGrant(profile, scopes);
  const update = (scopes: string[], version = 1) =>
    execute(db, actor, updateGrant, {
      organizationId,
      grantId: delegate.oauth.grantId,
      version,
      scopes,
    });
  await expect(update([])).rejects.toMatchObject(invalid);
  await expect(update(["invoice:read", "invoice:read"])).rejects.toMatchObject(invalid);
  await expect(update(["supplier:write"])).rejects.toMatchObject(invalid);
  await expect(update(["invoice:read", "offline_access"])).rejects.toMatchObject(denied);
  await expect(update(["invoice:send"])).rejects.toMatchObject(denied);
  await update(["directory:read", "supplier:read", "invoice:read"]);
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  await expect(update(["supplier:read"], 2)).rejects.toMatchObject(denied);
  await update(["invoice:read"], 2);
  const list = await execute(db, actor, listGrants, { organizationId });
  expect(list.allowedScopes).not.toContain("supplier:read");
  expect(list.grants[0]).toMatchObject({
    scopes,
    activeScopes: ["invoice:read"],
    version: 3,
  });
  await db.update(member).set({ role: "owner" }).where(eq(member.id, memberId));
  expect(await listPermissions(db, delegate, organizationId)).toEqual([
    "supplier:read",
    "invoice:read",
  ]);
});
