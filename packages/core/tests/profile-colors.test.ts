import { randomUUID } from "node:crypto";
import { member } from "@cinkbot/db";
import { expect, it } from "vitest";
import { execute, listBusinesses, updateBusinessProfile } from "../src/index.ts";
import { profileColors, type ProfileColor } from "../src/profile-colors.ts";
import { db, fixture } from "./profile-fixture.ts";

it("shares the selected preset with members of just that profile and reserves edits for its owner", async () => {
  const { actor, organizationId, other } = await fixture();
  const { actor: colleague } = await fixture();
  const input = { organizationId, expectedSlug: organizationId, slug: organizationId };
  const save = (expected: ProfileColor, value: ProfileColor) =>
    execute(db, actor, updateBusinessProfile, { ...input, profileColor: { expected, value } });
  await db.insert(member).values({
    id: randomUUID(),
    organizationId,
    userId: colleague.userId,
    role: "clerk",
    createdAt: new Date(),
  });
  let current: ProfileColor = "default";
  for (const value of [...profileColors.slice(1), "default"] as const) {
    await save(current, value);
    current = value;
    const profiles = await listBusinesses(db, colleague.userId);
    expect(profiles.find((p) => p.id === organizationId)?.profileColor).toBe(value);
    expect(profiles.some((p) => p.id === other)).toBe(false);
  }
  await expect(
    execute(db, colleague, updateBusinessProfile, {
      ...input,
      profileColor: { expected: "default", value: "blue" },
    })
  ).rejects.toMatchObject({ code: "access_denied" });
  await expect(
    execute(db, actor, updateBusinessProfile, {
      ...input,
      profileColor: { expected: "default", value: "#123456" },
    })
  ).rejects.toMatchObject({ code: "invalid_input" });
});

it("rejects a competing color edit and preserves the winner on legacy saves", async () => {
  const { actor, organizationId, other } = await fixture();
  const input = { organizationId, expectedSlug: organizationId, slug: organizationId };
  const results = await Promise.allSettled(
    ["blue", "rose"].map((value) =>
      execute(db, actor, updateBusinessProfile, {
        ...input,
        profileColor: { expected: "default", value },
      })
    )
  );
  expect(results).toContainEqual(expect.objectContaining({ status: "fulfilled" }));
  expect(results).toContainEqual({
    status: "rejected",
    reason: expect.objectContaining({ code: "conflict" }),
  });
  await execute(db, actor, updateBusinessProfile, input);
  const profiles = await listBusinesses(db, actor.userId);
  expect(profiles.find((p) => p.id === organizationId)?.profileColor).toBe(
    results[0].status === "fulfilled" ? "blue" : "rose"
  );
  expect(profiles.find((p) => p.id === other)?.profileColor).toBe("default");
});
