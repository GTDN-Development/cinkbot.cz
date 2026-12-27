import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { expect, it } from "vitest";
import { member } from "@cinkbot/db";
import {
  businessBySlug,
  execute,
  listBusinesses,
  readBusinessAvatar,
  readSupplierSettings,
  updateBillingProfile,
  updateBusinessProfile,
} from "../src/index.ts";
import { db, fixture } from "./profile-fixture.ts";

async function icon() {
  return sharp({ create: { width: 192, height: 192, channels: 3, background: "blue" } })
    .webp()
    .toBuffer();
}

it("isolates each profile icon and checks membership again on every read", async () => {
  const { actor, organizationId, other } = await fixture();
  const colleague = await fixture();
  const webp = await icon();
  await execute(db, actor, updateBusinessProfile, {
    organizationId,
    expectedSlug: organizationId,
    slug: "moje-dilna",
    avatar: { expectedId: null, webp },
  });
  const businesses = await listBusinesses(db, actor.userId);
  const id = businesses.find((b) => b.id === organizationId)!.avatarId!;
  expect(id).toBeTruthy();
  expect(businesses.find((b) => b.id === other)!.avatarId).toBeNull();
  expect(await readBusinessAvatar(db, actor.userId, id)).toEqual(webp);
  expect(await readBusinessAvatar(db, colleague.actor.userId, id)).toBeUndefined();
  const memberId = randomUUID();
  await db.insert(member).values({
    id: memberId,
    organizationId,
    userId: colleague.actor.userId,
    role: "clerk",
    createdAt: new Date(),
  });
  expect(await readBusinessAvatar(db, colleague.actor.userId, id)).toEqual(webp);
  await expect(
    execute(db, colleague.actor, updateBusinessProfile, {
      organizationId,
      expectedSlug: "moje-dilna",
      slug: "moje-dilna",
      avatar: { expectedId: id, webp: null },
    })
  ).rejects.toMatchObject({ code: "access_denied" });
  await db.delete(member).where(eq(member.id, memberId));
  expect(await readBusinessAvatar(db, colleague.actor.userId, id)).toBeUndefined();
});

it("saves the address and avatar together and invalidates replaced or removed icons", async () => {
  const { actor, organizationId, other } = await fixture();
  const webp = await icon();
  const save = (expectedId: string | null, data: Buffer | null, slug: string = organizationId) =>
    execute(db, actor, updateBusinessProfile, {
      organizationId,
      expectedSlug: organizationId,
      slug,
      avatar: { expectedId, webp: data },
    });
  const current = async () =>
    (await listBusinesses(db, actor.userId)).find((b) => b.id === organizationId)!;
  await save(null, webp);
  const original = await current();
  await expect(save(original.avatarId, null, other)).rejects.toMatchObject({ code: "duplicate" });
  expect(await current()).toEqual(original);
  await save(original.avatarId, webp);
  const changed = await current();
  expect(changed.avatarId).not.toBe(original.avatarId);
  expect(await readBusinessAvatar(db, actor.userId, original.avatarId!)).toBeUndefined();
  await expect(save(original.avatarId, null, "stara-karta")).rejects.toMatchObject({
    code: "conflict",
  });
  expect(await current()).toEqual(changed);
  await save(changed.avatarId, null);
  expect((await current()).avatarId).toBeNull();
  expect(await readBusinessAvatar(db, actor.userId, changed.avatarId!)).toBeUndefined();
});

it("saves billing details, address, color and avatar in one transaction", async () => {
  const { actor, organizationId, other } = await fixture();
  const read = () => execute(db, actor, readSupplierSettings, { organizationId });
  const initial = await read();
  const settings = { ...initial, name: "Dílna", city: "Brno" };
  const profile = {
    expectedSlug: organizationId,
    slug: "dilna-" + organizationId,
    profileColor: { expected: "default", value: "teal" },
    avatar: { expectedId: null, webp: await icon() },
  };
  const input = { organizationId, settings, profile };
  await expect(
    execute(db, actor, updateBillingProfile, { ...input, profile: { ...profile, slug: other } })
  ).rejects.toMatchObject({ code: "duplicate" });
  expect(await read()).toEqual(initial);

  const saved = await execute(db, actor, updateBillingProfile, input);
  expect(saved).toEqual({ ...settings, version: initial.version + 1 });
  expect(await read()).toEqual(saved);
  const businesses = await listBusinesses(db, actor.userId);
  const current = businesses.find((b) => b.id === organizationId)!;
  expect(current).toMatchObject({ name: settings.name, slug: profile.slug, profileColor: "teal" });
  expect(await readBusinessAvatar(db, actor.userId, current.avatarId!)).toEqual(
    profile.avatar.webp
  );

  const staleSlug = "stale-" + organizationId;
  await expect(
    execute(db, actor, updateBillingProfile, {
      organizationId,
      settings: initial,
      profile: {
        expectedSlug: profile.slug,
        slug: staleSlug,
        profileColor: { expected: "teal", value: "default" },
        avatar: { expectedId: current.avatarId, webp: null },
      },
    })
  ).rejects.toMatchObject({ code: "conflict" });
  expect(await listBusinesses(db, actor.userId)).toContainEqual(current);
  expect(await read()).toEqual(saved);
  expect(await businessBySlug(db, businesses, staleSlug)).toBeUndefined();
});

it("rejects cross-profile details and non-owner billing profile changes", async () => {
  const { actor, organizationId, other } = await fixture("clerk");
  const settings = await execute(db, actor, readSupplierSettings, { organizationId: other });
  const profile = { expectedSlug: organizationId, slug: "nova-" + organizationId };
  await expect(
    execute(db, actor, updateBillingProfile, { organizationId, settings, profile })
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    execute(db, actor, updateBillingProfile, {
      organizationId,
      settings: { ...settings, organizationId },
      profile,
    })
  ).rejects.toMatchObject({ code: "access_denied" });
});
