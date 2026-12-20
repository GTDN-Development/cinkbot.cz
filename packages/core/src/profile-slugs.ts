import { organization, profileSlug, type Database } from "@cinkbot/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { listBusinesses } from "./business.ts";
import { businessInput, defineOperation, id, OperationError } from "./operations.ts";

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

export const updateProfileSlug = defineOperation({
  name: "update_profile_slug",
  description: "Change the profile URL and keep previous URLs as aliases.",
  permission: "supplier:manage",
  kind: "write",
  input: businessInput.extend({
    expectedSlug: z.string().min(1).max(128),
    slug: z
      .string()
      .trim()
      .max(64)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  }),
  output: z.object({ id, slug: z.string() }),
  async run({ tx, business }, { expectedSlug, slug }) {
    try {
      const [updated] = await tx
        .update(organization)
        .set({ slug })
        .where(and(eq(organization.id, business.id), eq(organization.slug, expectedSlug)))
        .returning({ id: organization.id, slug: organization.slug });
      if (!updated) throw new OperationError("conflict");
      return updated;
    } catch (cause) {
      if (slugTaken(cause)) throw new OperationError("duplicate");
      throw cause;
    }
  },
});
