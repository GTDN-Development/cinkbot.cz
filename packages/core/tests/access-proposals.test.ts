import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";
import { approvalRequest, invitation, member, notificationPreferences, session } from "@cinkbot/db";
import { readBankSettings, readSecurity, readTeamAccess } from "../src/access-proposals.ts";
import {
  decideRequest,
  pruneApprovals,
  readBankChange,
  readSecurityChange,
  readTeamChange,
  requestBankChange,
  requestSecurityChange,
  requestTeamChange,
  reviewRequest,
} from "../src/approvals.ts";
import { createAuth } from "../src/auth.ts";
import { changeBankConnection, listBankConnections } from "../src/bank-connections.ts";
import { listBusinesses, readTeam } from "../src/business.ts";
import { listNotifications, setNotificationDigest } from "../src/notification-operations.ts";
import { revokeGrant, updateGrant } from "../src/oauth.ts";
import { execute } from "../src/operations.ts";
import { readPreferences, updatePreferences } from "../src/preferences.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { updateSupplierSettings } from "../src/supplier-operations.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

const invite = { action: "invite", email: "clerk@example.test", role: "clerk" };
const accounts = { action: "accounts", bankAccount: "123457/3030", version: 0 };
const denied = { code: "access_denied" };
const invalid = { code: "invalid_input" };
const missing = { code: "not_found" };
const conflict = { code: "conflict" };

async function stored(id: string) {
  const [row] = await db.select().from(approvalRequest).where(eq(approvalRequest.id, id));
  return row;
}

it("requires both permissions for each proposal and preference update", async () => {
  const profile = await fixture();
  const { organizationId } = profile;
  for (const suffix of ["read", "write"]) {
    const app = await delegateGrant(
      profile,
      ["bank", "team", "security", "preferences"].map((area) => area + ":" + suffix)
    );
    const revoke = { action: "revoke", grantId: app.oauth.grantId, version: 1 };
    await expect(
      execute(db, app, requestBankChange, { organizationId, change: accounts })
    ).rejects.toMatchObject(denied);
    await expect(
      execute(db, app, requestTeamChange, { organizationId, change: invite })
    ).rejects.toMatchObject(denied);
    await expect(
      execute(db, app, requestSecurityChange, { organizationId, change: revoke })
    ).rejects.toMatchObject(denied);
    await expect(
      execute(db, app, updatePreferences, { organizationId, version: 0, defaults: {} })
    ).rejects.toMatchObject(denied);
    if (suffix === "write") {
      await expect(execute(db, app, readPreferences, { organizationId })).rejects.toMatchObject(
        denied
      );
      await expect(execute(db, app, readSecurity, { organizationId })).rejects.toMatchObject(
        denied
      );
      await expect(execute(db, app, readTeamAccess, { organizationId })).rejects.toMatchObject(
        denied
      );
      await expect(execute(db, app, readBankSettings, { organizationId })).rejects.toMatchObject(
        denied
      );
    }
  }
  expect(await db.$count(approvalRequest, eq(approvalRequest.memberId, profile.memberId))).toBe(0);
});

it.each(["clerk", "accountant"])("keeps team and bank access owner-only for %s", async (role) => {
  const profile = await fixture(role);
  const { actor, organizationId } = profile;
  const app = await delegateGrant(profile, [
    "bank:read",
    "bank:write",
    "team:read",
    "team:write",
    "security:read",
    "security:write",
  ]);
  for (const caller of [app, { ...actor, surface: "webmcp" as const }]) {
    await expect(execute(db, caller, readTeamAccess, { organizationId })).rejects.toMatchObject(
      denied
    );
    await expect(execute(db, caller, readBankSettings, { organizationId })).rejects.toMatchObject(
      denied
    );
    await expect(
      execute(db, caller, requestTeamChange, { organizationId, change: invite })
    ).rejects.toMatchObject(denied);
    await expect(
      execute(db, caller, requestBankChange, { organizationId, change: accounts })
    ).rejects.toMatchObject(denied);
    const result = await execute(db, caller, readSecurity, { organizationId });
    expect(result.grants[0].activeScopes).toEqual(["security:read", "security:write"]);
  }
});

it("exposes only the receipt to the proposing grant and rechecks its version before review", async () => {
  const profile = await fixture();
  const { actor, organizationId, other } = profile;
  const scopes = ["team:read", "team:write", "security:read"];
  const app = await delegateGrant(profile, scopes);
  const second = await delegateGrant(profile, scopes);
  const start = Date.now();
  const { id, expiresAt, approvalUrl, status } = await execute(db, app, requestTeamChange, {
    organizationId,
    change: invite,
  });
  const key = { organizationId, id };
  expect(status).toBe("pending");
  expect(approvalUrl).toBe(
    new URL(`/p/${organizationId}/potvrzeni/${id}`, process.env.BETTER_AUTH_URL).href
  );
  expect(Date.parse(expiresAt) - start).toBeGreaterThanOrEqual(900_000);
  expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(900_000);
  expect(await execute(db, app, readTeamChange, key)).toEqual({ id, expiresAt, status });
  await expect(execute(db, app, readSecurityChange, key)).rejects.toMatchObject(missing);
  await expect(execute(db, second, readTeamChange, key)).rejects.toMatchObject(missing);
  await expect(
    execute(db, app, readTeamChange, { organizationId: other, id })
  ).rejects.toMatchObject(denied);
  await expect(
    execute(db, actor, reviewRequest, { organizationId: other, id })
  ).rejects.toMatchObject(missing);
  await expect(execute(db, app, reviewRequest, key)).rejects.toMatchObject(denied);
  expect(await execute(db, actor, reviewRequest, key)).toEqual({
    source: app.oauth.clientId,
    expiresAt,
    details: invite,
  });
  expect((await execute(db, actor, readTeam, { organizationId })).invitations).toEqual([]);
  await execute(db, actor, updateGrant, {
    organizationId,
    grantId: app.oauth.grantId,
    version: 1,
    scopes: ["team:read", "team:write"],
  });
  // Both required scopes still exist, but this request predates the new grant version.
  await expect(execute(db, actor, reviewRequest, key)).rejects.toMatchObject(denied);
  await execute(db, actor, revokeGrant, { organizationId, grantId: app.oauth.grantId });
  expect(await stored(id)).toBeUndefined();
  await expect(execute(db, actor, reviewRequest, key)).rejects.toMatchObject(missing);
});

it("binds WebMCP proposals to the originating session, hides details and prunes expired requests", async () => {
  const { actor, organizationId } = await fixture();
  const web = { ...actor, surface: "webmcp" as const };
  const second = { ...actor, sessionId: randomUUID() };
  await db.insert(session).values({
    id: second.sessionId,
    userId: actor.userId,
    token: randomUUID(),
    expiresAt: new Date(Date.now() + 3600000),
  });
  const { id } = await execute(db, web, requestTeamChange, { organizationId, change: invite });
  const key = { organizationId, id };
  expect(await execute(db, actor, reviewRequest, key)).toMatchObject({
    source: "WebMCP",
    details: invite,
  });
  await expect(execute(db, second, reviewRequest, key)).rejects.toMatchObject(denied);
  await expect(
    execute(db, { ...second, surface: "webmcp" }, readTeamChange, key)
  ).rejects.toMatchObject(missing);
  await expect(execute(db, web, reviewRequest, key)).rejects.toMatchObject(denied);
  const auth = createAuth(db, process.env.BETTER_AUTH_URL!, process.env.BETTER_AUTH_SECRET!);
  await expect(
    decideRequest(db, web, auth, new Headers(), { ...key, approve: true }, "password")
  ).rejects.toMatchObject(denied);
  const setExpiry = (age: number) =>
    db
      .update(approvalRequest)
      .set({ expiresAt: new Date(Date.now() - age) })
      .where(eq(approvalRequest.id, id));
  await setExpiry(1000);
  await expect(execute(db, actor, reviewRequest, key)).rejects.toMatchObject(missing);
  expect(await execute(db, web, readTeamChange, key)).toMatchObject({ id, status: "expired" });
  await pruneApprovals(db);
  expect(await stored(id)).toMatchObject({ status: "expired", proposal: null });
  await setExpiry(86_401_000);
  await pruneApprovals(db);
  await expect(execute(db, web, readTeamChange, key)).rejects.toMatchObject(missing);
});

it("uses opaque cancellation references, rejects owner changes and detects changed targets", async () => {
  const profile = await fixture();
  const { actor, memberId, organizationId } = profile;
  const app = await delegateGrant(profile, ["team:read", "team:write"]);
  const target = await fixture();
  const colleague = randomUUID();
  await db.insert(member).values({
    id: colleague,
    organizationId,
    userId: target.actor.userId,
    role: "clerk",
    createdAt: new Date(),
  });
  const privateId = randomUUID();
  await db.insert(invitation).values({
    id: privateId,
    organizationId,
    inviterId: actor.userId,
    email: invite.email,
    role: invite.role,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const team = await execute(db, app, readTeamAccess, { organizationId });
  const reference = team.invitations[0].id;
  expect(reference).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(team)).not.toContain(privateId);
  await expect(execute(db, app, readTeam, { organizationId })).rejects.toMatchObject(denied);
  const propose = (change: unknown) =>
    execute(db, app, requestTeamChange, { organizationId, change });
  await expect(propose({ ...invite, email: invite.email.toUpperCase() })).rejects.toMatchObject({
    code: "duplicate",
  });
  await expect(propose({ ...invite, role: "owner" })).rejects.toMatchObject(invalid);
  await expect(propose({ action: "remove", memberId })).rejects.toMatchObject(denied);
  await expect(
    propose({ action: "role", memberId: colleague, role: "clerk" })
  ).rejects.toMatchObject(invalid);
  await expect(propose({ action: "cancel", invitationId: privateId })).rejects.toMatchObject(
    invalid
  );
  await expect(propose({ action: "cancel", invitationId: "0".repeat(64) })).rejects.toMatchObject(
    missing
  );
  const { id } = await propose({ action: "cancel", invitationId: reference });
  const review = await execute(db, actor, reviewRequest, { organizationId, id });
  expect(review.details).toEqual({ ...invite, action: "cancel" });
  expect(JSON.stringify([review, await stored(id)])).not.toContain(privateId);
  await db.update(invitation).set({ status: "accepted" }).where(eq(invitation.id, privateId));
  await expect(execute(db, actor, reviewRequest, { organizationId, id })).rejects.toMatchObject(
    missing
  );
  const removal = await propose({ action: "remove", memberId: colleague });
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, colleague));
  const key = { organizationId, id: removal.id };
  await expect(execute(db, actor, reviewRequest, key)).rejects.toMatchObject(conflict);
  await db.update(member).set({ role: "clerk" }).where(eq(member.id, memberId));
  await expect(execute(db, actor, reviewRequest, key)).rejects.toMatchObject(denied);
});

it("keeps forwarding addresses private, previews account removal and rechecks the affected routing", async () => {
  vi.stubEnv("CINKBOT_BANK_MAIL_DOMAIN", "aviza.example.test");
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const app = await delegateGrant(profile, ["bank:read", "bank:write"]);
  const account = accounts.bankAccount;
  const replacement = "7654322/0100";
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Dílna"),
    bankAccount: account,
    additionalBankAccounts: [replacement],
    bankAccountLabels: { [account]: "Dílna", [replacement]: "Záloha" },
  });
  const connect = { action: "connect", account, autoMatch: true, trackBalance: false };
  const propose = (change: unknown) =>
    execute(db, app, requestBankChange, { organizationId, change });
  await expect(propose({ ...connect, account: "7654322/3030" })).rejects.toMatchObject(invalid);
  const pending = await propose(connect);
  expect(await execute(db, actor, listBankConnections, { organizationId })).toEqual([]);
  await execute(db, actor, changeBankConnection, { organizationId, ...connect });
  const [route] = await execute(db, actor, listBankConnections, { organizationId });
  expect(route.address).toContain("@aviza.example.test");
  await expect(execute(db, app, listBankConnections, { organizationId })).rejects.toMatchObject(
    denied
  );
  await expect(
    execute(db, actor, reviewRequest, { organizationId, id: pending.id })
  ).rejects.toMatchObject(conflict);
  const bank = await execute(db, app, readBankSettings, { organizationId });
  expect(bank.connections).toEqual([
    {
      id: route.id,
      version: route.version,
      account,
      autoMatch: true,
      trackBalance: false,
      problem: null,
    },
  ]);
  const rotate = { action: "rotate", id: route.id, version: route.version };
  await expect(propose({ ...rotate, action: "acknowledge" })).rejects.toMatchObject(conflict);
  await expect(propose({ ...rotate, version: route.version + 1 })).rejects.toMatchObject(conflict);
  const remove = {
    ...accounts,
    bankAccount: replacement,
    version: bank.version,
    additionalBankAccounts: [],
  };
  await expect(propose({ ...remove, version: 0 })).rejects.toMatchObject(conflict);
  await expect(
    propose({ ...remove, bankAccountLabels: { [account]: "Chyba" } })
  ).rejects.toMatchObject(invalid);
  const { id } = await propose(remove);
  const key = { organizationId, id };
  const review = await execute(db, actor, reviewRequest, key);
  expect(review.details).toMatchObject({
    action: "accounts",
    previousDefault: account,
    nextDefault: replacement,
    after: [{ account: replacement, label: "Záloha" }],
    disconnect: [{ account, id: route.id, version: route.version }],
  });
  expect(await execute(db, app, readBankChange, key)).toMatchObject({ id, status: "pending" });
  expect(JSON.stringify([bank, review, await stored(id)])).not.toContain(route.address);
  vi.stubEnv("CINKBOT_BANK_MAIL_DOMAIN", undefined);
  await expect(propose(rotate)).rejects.toMatchObject(denied);
  expect((await execute(db, actor, reviewRequest, key)).details).toEqual(review.details);
  vi.stubEnv("CINKBOT_BANK_MAIL_DOMAIN", "aviza.example.test");
  await execute(db, actor, changeBankConnection, { organizationId, ...rotate });
  await expect(execute(db, actor, reviewRequest, key)).rejects.toMatchObject(conflict);
});

it("limits security changes to the member's original consent, role and target version", async () => {
  const profile = await fixture("accountant");
  const { actor, organizationId } = profile;
  const app = await delegateGrant(profile, ["security:read", "security:write"]);
  const target = await delegateGrant(profile, [
    "preferences:read",
    "preferences:write",
    "bank:read",
    "offline_access",
  ]);
  const stranger = await delegateGrant(await fixture(), ["preferences:read"]);
  const { grantId } = target.oauth;
  const security = await execute(db, app, readSecurity, { organizationId });
  expect(security.grants.map((g) => g.id).sort()).toEqual([grantId, app.oauth.grantId].sort());
  const propose = (change: unknown) =>
    execute(db, app, requestSecurityChange, { organizationId, change });
  const revoke = { action: "revoke", grantId, version: 1 };
  await expect(propose({ ...revoke, grantId: stranger.oauth.grantId })).rejects.toMatchObject(
    conflict
  );
  await expect(propose({ ...revoke, version: 2 })).rejects.toMatchObject(conflict);
  const change = { ...revoke, action: "permissions", scopes: ["preferences:read"] };
  for (const scopes of [
    [],
    ["bank:read"],
    ["directory:read"],
    ["preferences:write"],
    ["preferences:read", "preferences:read"],
  ]) {
    await expect(propose({ ...change, scopes })).rejects.toMatchObject(invalid);
  }
  const { id } = await propose(change);
  const key = { organizationId, id };
  expect(await execute(db, app, readSecurityChange, key)).toMatchObject({ id, status: "pending" });
  expect((await execute(db, actor, reviewRequest, key)).details).toMatchObject({
    grantId,
    currentScopes: ["preferences:read", "preferences:write", "offline_access"],
    scopes: ["preferences:read", "offline_access"],
  });
  await execute(db, actor, updateGrant, {
    organizationId,
    grantId,
    version: 1,
    scopes: change.scopes,
  });
  await expect(execute(db, actor, reviewRequest, key)).rejects.toMatchObject(conflict);
  const next = await propose({ ...revoke, version: 2 });
  expect(
    (await execute(db, actor, reviewRequest, { organizationId, id: next.id })).details
  ).toMatchObject({
    action: "revoke",
    grantId,
    currentScopes: ["preferences:read", "offline_access"],
  });
});

it("shares preference versions with the digest form, preserves delivery markers and isolates memberships", async () => {
  vi.stubEnv("CINKBOT_BANK_MAIL_DOMAIN", "aviza.example.test");
  const profile = await fixture("clerk");
  const { actor, memberId, organizationId, other } = profile;
  const app = await delegateGrant(profile, ["preferences:read", "preferences:write"]);
  const initial = await execute(db, app, readPreferences, { organizationId });
  expect(initial).toEqual({
    version: 0,
    defaults: {},
    digestKinds: [],
    availableDigestKinds: ["reminder", "delivery", "recurring"],
  });
  const update = (version: number, patch: object) =>
    execute(db, app, updatePreferences, { organizationId, version, ...patch });
  for (const patch of [
    {},
    { digestKinds: ["payment"] },
    { digestKinds: ["delivery", "delivery"] },
    { defaults: { theme: "bad" } },
    { defaults: { contact: "custom" } },
    { defaults: { memberId } },
    { memberId, digestKinds: [] },
  ])
    await expect(update(0, patch)).rejects.toMatchObject(invalid);
  const defaults = {
    theme: "dark",
    overview: "quarter",
    contact: "all",
    invoices: "rollingYear",
    customers: "month",
    hideCustomersReport: true,
    hideInvoicesReport: false,
    quarters: true,
  };
  expect(await update(0, { defaults })).toEqual({ ...initial, version: 1, defaults });
  expect(
    (await listBusinesses(db, actor.userId)).find((p) => p.id === organizationId)?.defaults
  ).toEqual(defaults);
  const lastDigestOn = "2025-01-02";
  await db
    .update(notificationPreferences)
    .set({ lastDigestOn })
    .where(eq(notificationPreferences.memberId, memberId));
  await execute(db, actor, setNotificationDigest, {
    organizationId,
    version: 1,
    kinds: ["delivery"],
  });
  await expect(update(1, { defaults: {} })).rejects.toMatchObject(conflict);
  expect(await execute(db, app, readPreferences, { organizationId })).toEqual({
    ...initial,
    version: 2,
    defaults,
    digestKinds: ["delivery"],
  });
  expect(await update(2, { defaults: {} })).toEqual({
    ...initial,
    version: 3,
    digestKinds: ["delivery"],
  });
  const opened = await execute(db, actor, listNotifications, { organizationId });
  expect(opened.digestVersion).toBe(3);
  expect(await update(3, { digestKinds: [] })).toEqual({ ...initial, version: 4 });
  await expect(
    execute(db, actor, setNotificationDigest, {
      organizationId,
      version: opened.digestVersion,
      kinds: opened.digestKinds,
    })
  ).rejects.toMatchObject(conflict);
  expect(await execute(db, actor, listNotifications, { organizationId })).toMatchObject({
    digestKinds: [],
    digestVersion: 4,
  });
  const [row] = await db
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.memberId, memberId));
  expect(row.lastDigestOn).toBe(lastDigestOn);
  await expect(execute(db, app, readPreferences, { organizationId: other })).rejects.toMatchObject(
    denied
  );
  const separate = await execute(db, actor, readPreferences, { organizationId: other });
  expect(separate).toMatchObject({ version: 0, defaults: {}, digestKinds: [] });
  expect(separate.availableDigestKinds).toContain("payment");
});
