import { and, asc, eq, gt, sql } from "drizzle-orm";
import {
  invitation,
  member,
  organization,
  notificationPreferences,
  profileAvatar,
  supplierSettings,
  user,
  type Database,
} from "@cinkbot/db";
import { z } from "zod";
import { businessInput, defineOperation, id, OperationError, profile, role } from "./operations.ts";
import { preferenceDefaults } from "./preferences.ts";
import { profileColors } from "./profile-colors.ts";

export const readBusinessProfile = defineOperation({
  name: "read_business_profile",
  description: "Read a business name and the current member's role.",
  permission: "business:read",
  kind: "read",
  input: businessInput,
  output: profile,
  async run({ business }) {
    return business;
  },
});

export const readTeam = defineOperation({
  name: "read_team",
  description: "List members and pending invitations for one business.",
  permission: "team:manage",
  kind: "read",
  input: businessInput,
  output: z.object({
    members: z.array(z.object({ id, name: z.string(), email: z.string(), role })),
    invitations: z.array(z.object({ id, email: z.string(), role })),
  }),
  async run({ tx, business }) {
    const members = await tx
      .select({ id: member.id, name: user.name, email: user.email, role: member.role })
      .from(member)
      .innerJoin(user, eq(member.userId, user.id))
      .where(eq(member.organizationId, business.id))
      .orderBy(asc(member.createdAt));
    const invitations = await tx
      .select({ id: invitation.id, email: invitation.email, role: invitation.role })
      .from(invitation)
      .where(
        and(
          eq(invitation.organizationId, business.id),
          eq(invitation.status, "pending"),
          gt(invitation.expiresAt, sql`now() at time zone 'UTC'`)
        )
      )
      .orderBy(asc(invitation.createdAt));
    return {
      members: members.map((row) => ({ ...row, role: role.parse(row.role) })),
      invitations: invitations.map((row) => ({ ...row, role: role.parse(row.role) })),
    };
  },
});

export const cancelInvitation = defineOperation({
  name: "cancel_invitation",
  description: "Cancel one pending invitation in this business.",
  permission: "team:manage",
  kind: "write",
  input: businessInput.extend({ invitationId: id }),
  output: z.object({ id }),
  async run({ tx, business }, { invitationId }) {
    // Acceptance and cancellation both compete for the same pending row.
    const [cancelled] = await tx
      .update(invitation)
      .set({ status: "canceled" })
      .where(
        and(
          eq(invitation.id, invitationId),
          eq(invitation.organizationId, business.id),
          eq(invitation.status, "pending")
        )
      )
      .returning({ id: invitation.id });
    if (!cancelled) throw new OperationError("access_denied");
    return cancelled;
  },
});

export async function readBusinessAvatar(db: Database, userId: string, avatarId: string) {
  const [row] = await db
    .select({ webp: profileAvatar.webp })
    .from(profileAvatar)
    .innerJoin(member, eq(member.organizationId, profileAvatar.organizationId))
    .where(and(eq(profileAvatar.id, avatarId), eq(member.userId, userId)));
  return row?.webp;
}

export async function listBusinesses(db: Database, userId: string) {
  const businesses = await db
    .select({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      avatarId: profileAvatar.id,
      profileColor: organization.profileColor,
      defaults: notificationPreferences.defaults,
      role: member.role,
      ico: sql<string>`coalesce(${supplierSettings.ico}, '')`,
    })
    .from(member)
    .innerJoin(organization, eq(member.organizationId, organization.id))
    .leftJoin(notificationPreferences, eq(notificationPreferences.memberId, member.id))
    .leftJoin(profileAvatar, eq(profileAvatar.organizationId, organization.id))
    .leftJoin(supplierSettings, eq(supplierSettings.organizationId, organization.id))
    .where(eq(member.userId, userId))
    .orderBy(asc(organization.name), asc(organization.id));
  return profile
    .extend({
      slug: z.string(),
      ico: z.string(),
      avatarId: z.uuid().nullable(),
      profileColor: z.enum(profileColors),
      defaults: preferenceDefaults.nullable().transform((v) => v ?? undefined),
    })
    .array()
    .parse(businesses);
}
