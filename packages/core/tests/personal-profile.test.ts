import { eq } from "drizzle-orm";
import sharp from "sharp";
import { expect, it } from "vitest";
import { user, userAvatar } from "@cinkbot/db";
import { normalizeAvatar, readAvatar, savePersonalProfile } from "../src/personal-profile.ts";
import { logoMaxBytes } from "../src/supplier.ts";
import { db, fixture } from "./profile-fixture.ts";

it("keeps a metadata-free thumbnail and rejects non-raster, oversized and truncated files", async () => {
  const input = await sharp({
    create: { width: 320, height: 200, channels: 3, background: "purple" },
  })
    .withMetadata()
    .jpeg()
    .toBuffer();
  const bytes = await normalizeAvatar(input);
  const meta = await sharp(bytes!).metadata();
  expect(meta).toMatchObject({ format: "webp", width: 192, height: 192 });
  expect(meta.exif).toBeUndefined();
  expect(
    await normalizeAvatar(
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')
    )
  ).toBeNull();
  expect(await normalizeAvatar(Buffer.concat([input, Buffer.alloc(logoMaxBytes)]))).toBeNull();
  expect(await normalizeAvatar(input.subarray(0, 20))).toBeNull();
});

it("keeps only the latest private photo, even when a stale tab submits a change", async () => {
  const { actor } = await fixture("clerk");
  const current = { id: actor.userId, name: "Test", avatar: null };
  const get = async () => {
    const [row] = await db
      .select({ id: user.id, name: user.name, avatar: user.image })
      .from(user)
      .where(eq(user.id, current.id));
    return row;
  };
  const first = Buffer.from("first");
  const second = Buffer.from("second");
  expect(await savePersonalProfile(db, current, "Test", first)).toBe(true);
  const saved = await get();
  expect(await readAvatar(db, saved.id, saved.avatar!)).toEqual(first);
  expect(await readAvatar(db, (await fixture()).actor.userId, saved.avatar!)).toBeUndefined();
  expect(await savePersonalProfile(db, current, "Stale", null)).toBe(false);
  expect(await savePersonalProfile(db, saved, "Eva", undefined)).toBe(true);
  expect(await readAvatar(db, saved.id, saved.avatar!)).toEqual(first);
  expect(await savePersonalProfile(db, await get(), "Eva", second)).toBe(true);
  expect(await readAvatar(db, saved.id, saved.avatar!)).toBeUndefined();
  const replaced = await get();
  expect(await readAvatar(db, saved.id, replaced.avatar!)).toEqual(second);
  expect(await savePersonalProfile(db, replaced, "Eva", null)).toBe(true);
  expect(await get()).toEqual({ ...current, name: "Eva" });
  expect(await db.select().from(userAvatar).where(eq(userAvatar.userId, current.id))).toHaveLength(
    0
  );
});
