import { randomUUID } from "node:crypto";
import { organization, profileAvatar, profileSlug, type Database } from "@cinkbot/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { listBusinesses } from "./business.ts";
import { businessInput, defineOperation, id, OperationError } from "./operations.ts";
import { profileColors } from "./profile-colors.ts";

export function slugTaken(error: unknown) {
  // Both the Better Auth table and the alias registry reject concurrent claims.
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "constraint" in cause &&
    (cause.constraint === "organization_slug_unique" || cause.constraint === "profile_slug_pkey")
  );
}

export async function suggestProfileSlug(db: Database, name: string) {
  const { rows } = await db.execute<{ slug: string }>(
    sql`select suggest_profile_slug(${name}) as slug`
  );
  return rows[0]!.slug;
}

export async function businessBySlug(
  db: Database,
  businesses: Awaited<ReturnType<typeof listBusinesses>>,
  slug: string | undefined
) {
  const current = businesses.find((business) => business.slug === slug);
  if (current || !slug || !businesses.length) return current;
  // Never look up or disclose an alias outside this user's memberships.
  const [alias] = await db
    .select({ id: profileSlug.organizationId })
    .from(profileSlug)
    .where(
      and(
        eq(profileSlug.slug, slug),
        inArray(
          profileSlug.organizationId,
          businesses.map((business) => business.id)
        )
      )
    );
  return businesses.find((business) => business.id === alias?.id);
}

export const updateBusinessProfile = defineOperation({
  name: "update_business_profile",
  description: "Update the business avatar, color and URL, keeping previous URLs as aliases.",
  permission: "supplier:manage",
  kind: "write",
  input: businessInput.extend({
    expectedSlug: z.string().min(1).max(128),
    profileColor: z
      .strictObject({ expected: z.enum(profileColors), value: z.enum(profileColors) })
      .optional(),
    avatar: z
      .strictObject({
        expectedId: z.uuid().nullable(),
        webp: z.instanceof(Buffer).nullable(),
      })
      .optional(),
    slug: z
      .string()
      .trim()
      .max(64)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  }),
  output: z.object({ id, slug: z.string() }),
  async run({ tx, business }, { expectedSlug, slug, avatar, profileColor }) {
    // Authorization already locked the organization. Check the original icon before
    // changing the profile so a stale tab cannot overwrite a newer upload.
    if (avatar) {
      const [current] = await tx
        .select({ id: profileAvatar.id })
        .from(profileAvatar)
        .where(eq(profileAvatar.organizationId, business.id));
      if ((current?.id ?? null) !== avatar.expectedId) throw new OperationError("conflict");
    }
    try {
      const [updated] = await tx
        .update(organization)
        .set({ slug, profileColor: profileColor?.value })
        .where(
          and(
            eq(organization.id, business.id),
            eq(organization.slug, expectedSlug),
            profileColor && eq(organization.profileColor, profileColor.expected)
          )
        )
        .returning({ id: organization.id, slug: organization.slug });
      if (!updated) throw new OperationError("conflict");
      if (avatar) {
        if (avatar.webp) {
          const image = { id: randomUUID(), webp: avatar.webp };
          await tx
            .insert(profileAvatar)
            .values({ organizationId: business.id, ...image })
            .onConflictDoUpdate({ target: profileAvatar.organizationId, set: image });
        } else {
          await tx.delete(profileAvatar).where(eq(profileAvatar.organizationId, business.id));
        }
      }
      return updated;
    } catch (cause) {
      if (slugTaken(cause)) throw new OperationError("duplicate");
      throw cause;
    }
  },
});
