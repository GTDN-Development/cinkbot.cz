import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { createDatabase, invitation } from "@cinkbot/db";
import {
  createAuth,
  execute,
  listBusinesses,
  manageOrganization,
  readBusinessProfile,
  readInvitationPreview,
  readTeam,
} from "../src/index.ts";

if (process.env.CINKBOT_TEST_DB !== "1")
  throw new Error("Run pnpm test from the workspace root with Docker running.");
const db = createDatabase(process.env.DATABASE_URL!);
const auth = createAuth(db, process.env.BETTER_AUTH_URL!, process.env.BETTER_AUTH_SECRET!);
afterAll(() => db.$client.end());

async function register() {
  const email = randomUUID() + "@example.test";
  const result = await auth.api.signUpEmail({
    body: { name: "Test User", email, password: randomUUID() },
    returnHeaders: true,
  });
  const headers = new Headers({
    cookie: result.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  });
  const current = async () => {
    const value = await auth.api.getSession({ headers });
    if (!value) throw new Error("Missing session");
    return value;
  };
  const { session, user } = await current();
  const actor = { userId: user.id, sessionId: session.id };
  const command = (input: unknown) => manageOrganization({ db, auth }, headers, input);
  const create = async (name: string) => {
    await command({ action: "createBusiness", name });
    const organizationId = (await current()).session.activeOrganizationId;
    if (!organizationId) throw new Error("Business was not selected");
    return organizationId;
  };
  const profile = (organizationId: string) =>
    execute(db, actor, readBusinessProfile, { organizationId });
  const team = (organizationId: string) => execute(db, actor, readTeam, { organizationId });
  return { actor, headers, email, command, create, profile, team, current };
}

it("switches businesses without trusting the selected ID or a forged actor", async () => {
  const owner = await register();
  const outsider = await register();
  const first = await owner.create("First Company");
  const second = await owner.create("Second Company");
  expect(second).not.toBe(first);
  expect((await owner.current()).session.activeOrganizationId).toBe(second);
  await owner.command({ action: "switchBusiness", organizationId: first });
  expect((await owner.current()).session.activeOrganizationId).toBe(first);
  expect(await owner.profile(first)).toEqual({ id: first, name: "First Company", role: "owner" });
  expect(await listBusinesses(db, owner.actor.userId)).toEqual([
    { id: first, name: "First Company", role: "owner" },
    { id: second, name: "Second Company", role: "owner" },
  ]);
  expect(await listBusinesses(db, outsider.actor.userId)).toEqual([]);
  await expect(outsider.profile(first)).rejects.toMatchObject({ code: "access_denied" });
  await expect(outsider.profile(randomUUID())).rejects.toMatchObject({ code: "access_denied" });
  await expect(
    outsider.command({ action: "switchBusiness", organizationId: first })
  ).rejects.toThrow();
  await expect(
    execute(db, { ...owner.actor, sessionId: outsider.actor.sessionId }, readBusinessProfile, {
      organizationId: first,
    })
  ).rejects.toMatchObject({ code: "access_denied" });
  await expect(
    execute(db, outsider.actor, readBusinessProfile, {
      organizationId: first,
      userId: owner.actor.userId,
    })
  ).rejects.toMatchObject({ code: "invalid_input" });
  await auth.api.signOut({ headers: owner.headers });
  await expect(owner.profile(first)).rejects.toMatchObject({ code: "access_denied" });
});

it("limits invitations, role changes and removal to the owner and the intended business", async () => {
  const owner = await register();
  const colleague = await register();
  const organizationId = await owner.create("Company");
  const other = await owner.create("Other");
  const invite = { action: "inviteMember", email: colleague.email, organizationId, role: "clerk" };
  await expect(owner.command({ ...invite, role: "owner" })).rejects.toMatchObject({
    code: "invalid_input",
  });
  const token = (await owner.command(invite)).invite!;
  expect(await readInvitationPreview(auth, new Headers(), token)).toBeNull();
  expect(await readInvitationPreview(auth, owner.headers, token)).toBeNull();
  expect(await readInvitationPreview(auth, colleague.headers, randomUUID())).toBeNull();
  expect(await readInvitationPreview(auth, colleague.headers, token)).toEqual({
    name: "Company",
    role: "clerk",
  });
  const accept = { action: "acceptInvitation", invite: token };
  await expect(owner.command(accept)).rejects.toThrow();
  await colleague.command(accept);
  expect(await readInvitationPreview(auth, colleague.headers, token)).toBeNull();
  await expect(colleague.command(accept)).rejects.toThrow();
  expect((await colleague.profile(organizationId)).role).toBe("clerk");
  await expect(colleague.profile(other)).rejects.toMatchObject({ code: "access_denied" });
  await expect(colleague.team(organizationId)).rejects.toMatchObject({ code: "access_denied" });
  await expect(colleague.command({ ...invite, email: "another@example.test" })).rejects.toThrow();
  const { members } = await owner.team(organizationId);
  const memberId = members.find((m) => m.email === colleague.email)!.id;
  const ownerId = members.find((m) => m.role === "owner")!.id;
  const change = { action: "changeRole", memberId, organizationId, role: "accountant" };
  await expect(colleague.command(change)).rejects.toThrow();
  await expect(owner.command({ ...change, organizationId: other })).rejects.toThrow();
  await expect(owner.command({ ...change, memberId: ownerId })).rejects.toThrow();
  await owner.command(change);
  expect((await colleague.profile(organizationId)).role).toBe("accountant");
  expect(await listBusinesses(db, colleague.actor.userId)).toEqual([
    { id: organizationId, name: "Company", role: "accountant" },
  ]);
  await owner.command({ action: "removeMember", memberId, organizationId });
  await expect(colleague.profile(organizationId)).rejects.toMatchObject({ code: "access_denied" });
  expect(await listBusinesses(db, colleague.actor.userId)).toEqual([]);
});

it("invalidates cancelled invitations and rejects cross-business cancellation", async () => {
  const owner = await register();
  const invited = await register();
  const organizationId = await owner.create("Company");
  const other = await owner.create("Other");
  const { invite } = await owner.command({
    action: "inviteMember",
    organizationId,
    email: invited.email,
    role: "accountant",
  });
  const cancel = { action: "cancelInvitation", organizationId, invitationId: invite };
  await expect(owner.command({ ...cancel, organizationId: other })).rejects.toThrow();
  expect(await readInvitationPreview(auth, invited.headers, invite!)).toEqual({
    name: "Company",
    role: "accountant",
  });
  await owner.command(cancel);
  expect(await readInvitationPreview(auth, invited.headers, invite!)).toBeNull();
  await expect(invited.command({ action: "acceptInvitation", invite })).rejects.toThrow();
  expect((await owner.team(organizationId)).invitations).toHaveLength(0);
});

it("hides an expired invitation from the intended recipient", async () => {
  const owner = await register();
  const invited = await register();
  const organizationId = await owner.create("Company");
  const { invite } = await owner.command({
    action: "inviteMember",
    organizationId,
    email: invited.email,
    role: "accountant",
  });
  await db
    .update(invitation)
    .set({ expiresAt: new Date(0) })
    .where(eq(invitation.id, invite!));
  expect(await readInvitationPreview(auth, invited.headers, invite!)).toBeNull();
});

it("allows only one outcome if the recipient accepts while the owner cancels", async () => {
  const owner = await register();
  const invited = await register();
  const organizationId = await owner.create("Company");
  const { invite } = await owner.command({
    action: "inviteMember",
    organizationId,
    email: invited.email,
    role: "clerk",
  });
  const [accept, cancel] = await Promise.allSettled([
    invited.command({ action: "acceptInvitation", invite }),
    owner.command({ action: "cancelInvitation", organizationId, invitationId: invite }),
  ]);
  expect(accept.status).not.toBe(cancel.status);
  const team = await owner.team(organizationId);
  expect(team.invitations).toHaveLength(0);
  expect(team.members.some((item) => item.email === invited.email)).toBe(
    accept.status === "fulfilled"
  );
});
