import { expect, it } from "vitest";
import { businessBySlug, execute, listBusinesses, updateBusinessProfile } from "../src/index.ts";
import { suggestProfileSlug } from "../src/profile-slugs.ts";
import { db, fixture } from "./profile-fixture.ts";

it("keeps UUID bookmarks and aliases scoped to the original profile", async () => {
  const { actor, organizationId, other } = await fixture();
  const rename = (expectedSlug: string, slug: string, id = organizationId) =>
    execute(db, actor, updateBusinessProfile, { organizationId: id, expectedSlug, slug });
  await rename(organizationId, "prvni-adresa");
  await rename("prvni-adresa", "druha-adresa");
  const profiles = await listBusinesses(db, actor.userId);
  const outsider = await fixture();
  const unrelated = await listBusinesses(db, outsider.actor.userId);
  for (const slug of [organizationId, "prvni-adresa", "druha-adresa"]) {
    expect(await businessBySlug(db, profiles, slug)).toMatchObject({
      id: organizationId,
      slug: "druha-adresa",
    });
    expect(await businessBySlug(db, unrelated, slug)).toBeUndefined();
    await expect(rename(other, slug, other)).rejects.toMatchObject({ code: "duplicate" });
  }
  expect(await suggestProfileSlug(db, "První adresa")).toBe("prvni-adresa-2");
  await expect(rename("prvni-adresa", "stale")).rejects.toMatchObject({ code: "conflict" });
  await expect(rename("druha-adresa", "prvni-adresa")).resolves.toEqual({
    id: organizationId,
    slug: "prvni-adresa",
  });
});

it("allows only one simultaneous claim to a new address", async () => {
  const { actor, organizationId, other } = await fixture();
  const results = await Promise.allSettled(
    [organizationId, other].map((id) =>
      execute(db, actor, updateBusinessProfile, {
        organizationId: id,
        expectedSlug: id,
        slug: "stejna-adresa",
      })
    )
  );
  expect(results).toContainEqual(expect.objectContaining({ status: "fulfilled" }));
  expect(results).toContainEqual({
    status: "rejected",
    reason: expect.objectContaining({ code: "duplicate" }),
  });
});

it.each(["clerk", "accountant"])("prevents a %s from changing a profile address", async (role) => {
  const { actor, organizationId } = await fixture(role);
  await expect(
    execute(db, actor, updateBusinessProfile, {
      organizationId,
      expectedSlug: organizationId,
      slug: "nova-adresa",
    })
  ).rejects.toMatchObject({ code: "access_denied" });
});

it("only accepts a short, lowercase URL segment", () => {
  for (const slug of ["", "Žluťoučký", "../a", "a/b", "-a", "a-", "a--b", "a b", "a".repeat(65)]) {
    expect(
      updateBusinessProfile.input.safeParse({ organizationId: "id", expectedSlug: "stara", slug })
        .success
    ).toBe(false);
  }
});
