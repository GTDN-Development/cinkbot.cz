import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import sharp from "sharp";
import { user, userAvatar, type Database } from "@cinkbot/db";
import { logoMaxBytes, logoMaxPixels } from "./supplier.ts";
import { isRasterImage } from "./raster.ts";

// Only persist a small, re-encoded square. Never store original image metadata.
export async function normalizeAvatar(bytes: Buffer) {
  if (bytes.length > logoMaxBytes || !isRasterImage(bytes)) return null;
  try {
    const image = sharp(bytes, { limitInputPixels: logoMaxPixels, failOn: "warning" });
    const metadata = await image.metadata();
    if (!["png", "jpeg", "webp"].includes(metadata.format) || (metadata.pages ?? 1) !== 1)
      return null;
    return await image
      .autoOrient()
      .resize(192, 192, { fit: "cover" })
      .webp()
      .timeout({ seconds: 4 })
      .toBuffer();
  } catch {
    return null;
  }
}

// The session determines the user. Match both previous values to avoid losing edits in another tab.
export async function savePersonalProfile(
  db: Database,
  current: { id: string; name: string; avatar: string | null },
  name: string,
  avatar: Buffer | null | undefined
) {
  return db.transaction(async (tx) => {
    const [saved] = await tx
      .update(user)
      .set({
        name,
        image: avatar === undefined ? undefined : avatar ? "/profil/avatar/" + randomUUID() : null,
      })
      .where(
        and(
          eq(user.id, current.id),
          eq(user.name, current.name),
          current.avatar ? eq(user.image, current.avatar) : isNull(user.image)
        )
      )
      .returning({ id: user.id });
    if (!saved) return false;
    if (avatar) {
      await tx
        .insert(userAvatar)
        .values({ userId: saved.id, webp: avatar })
        .onConflictDoUpdate({ target: userAvatar.userId, set: { webp: avatar } });
    } else if (avatar === null) {
      await tx.delete(userAvatar).where(eq(userAvatar.userId, saved.id));
    }
    return true;
  });
}

export async function readAvatar(db: Database, userId: string, path: string) {
  const [row] = await db
    .select({ webp: userAvatar.webp })
    .from(userAvatar)
    .innerJoin(user, eq(userAvatar.userId, user.id))
    .where(and(eq(user.id, userId), eq(user.image, path)));
  return row?.webp;
}
