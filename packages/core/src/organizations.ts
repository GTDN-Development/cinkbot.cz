import { randomUUID } from "node:crypto";
import { isAPIError } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { member, type Database } from "@cinkbot/db";
import { z } from "zod";
import type { Auth } from "./auth.ts";
import { businessInput, execute, id, OperationError, role } from "./operations.ts";
import { cancelInvitation, readBusinessProfile } from "./business.ts";

const assignable = role.exclude(["owner"]);

function slugTaken(error: unknown) {
  if (isAPIError(error)) return error.body?.code === "ORGANIZATION_ALREADY_EXISTS";
  // Two simultaneous requests can both pass Better Auth's availability check.
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "constraint" in cause &&
    cause.constraint === "organization_slug_unique"
  );
}

async function createBusiness(auth: Auth, headers: Headers, name: string) {
  // Choose the route just once. Editing the supplier name keeps existing links valid.
  const base = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 48)
    .replace(/^-|-$/g, "");
  // Suffix every name so a user cannot tell if a different owner registered the same name.
  for (let attempt = 0; ; attempt++) {
    const slug = (base || "profil") + "-" + randomUUID().slice(0, 8);
    try {
      const created = await auth.api.createOrganization({ headers, body: { name, slug } });
      return { organizationId: created.id };
    } catch (error) {
      if (attempt >= 2 || !slugTaken(error)) throw error;
    }
  }
}

export async function readInvitationPreview(auth: Auth, headers: Headers, invite: string) {
  if (!/^[\w-]{16,128}$/.test(invite)) return null;
  try {
    // Better Auth checks the session email, invitation status and expiration.
    const invitation = await auth.api.getInvitation({ headers, query: { id: invite } });
    return { name: invitation.organizationName, role: assignable.parse(invitation.role) };
  } catch (cause) {
    if (!isAPIError(cause)) throw cause;
    if (cause.statusCode === 401) return null;
    switch (cause.body?.code) {
      case "INVITATION_NOT_FOUND":
      case "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION":
      case "EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION":
      case "ORGANIZATION_NOT_FOUND":
      case "INVITER_IS_NO_LONGER_A_MEMBER_OF_THE_ORGANIZATION":
        return null;
      default:
        throw cause;
    }
  }
}

export const organizationCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("createBusiness"), name: z.string().trim().min(1).max(100) }),
  businessInput.extend({ action: z.literal("switchBusiness") }),
  businessInput.extend({
    action: z.literal("inviteMember"),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    role: assignable,
  }),
  businessInput.extend({ action: z.literal("changeRole"), memberId: id, role: assignable }),
  businessInput.extend({ action: z.literal("removeMember"), memberId: id }),
  cancelInvitation.input.extend({ action: z.literal("cancelInvitation") }),
  z.object({ action: z.literal("acceptInvitation"), invite: id }),
]);

// Never forward a client-supplied user ID or arbitrary role to Better Auth.
export async function manageOrganization(
  { db, auth }: { db: Database; auth: Auth },
  headers: Headers,
  raw: unknown
): Promise<{ invite?: string; email?: string; organizationId?: string }> {
  const request = organizationCommand.safeParse(raw);
  if (!request.success) throw new OperationError("invalid_input");
  const command = request.data;
  const api = auth.api;
  // Authorize in the requested business before looking up any target by ID.
  // A stale tab must never redirect an action to the newly selected business.
  if ("organizationId" in command) {
    const identity = await api.getSession({ headers, query: { disableCookieCache: true } });
    if (!identity) throw new OperationError("access_denied");
    const actor = { userId: identity.user.id, sessionId: identity.session.id };
    if (command.action === "cancelInvitation") {
      await execute(db, actor, cancelInvitation, {
        organizationId: command.organizationId,
        invitationId: command.invitationId,
      });
      return {};
    }
    const current = await execute(db, actor, readBusinessProfile, {
      organizationId: command.organizationId,
    });
    if (command.action !== "switchBusiness" && current.role !== "owner") {
      throw new OperationError("access_denied");
    }
  }
  switch (command.action) {
    case "createBusiness":
      return createBusiness(auth, headers, command.name);
    case "switchBusiness":
      await api.setActiveOrganization({
        headers,
        body: { organizationId: command.organizationId },
      });
      return { organizationId: command.organizationId };
    case "inviteMember": {
      const { organizationId, email, role } = command;
      const result = await api.createInvitation({ headers, body: { email, organizationId, role } });
      return { invite: result.id, email };
    }
    case "acceptInvitation": {
      const accepted = await api.acceptInvitation({
        headers,
        body: { invitationId: command.invite },
      });
      return { organizationId: accepted.member.organizationId };
    }
    case "changeRole":
    case "removeMember": {
      const { organizationId, memberId } = command;
      const [target] = await db
        .select({ role: member.role })
        .from(member)
        .where(and(eq(member.id, memberId), eq(member.organizationId, organizationId)));
      if (!target || target.role === "owner") throw new OperationError("access_denied");
      if (command.action === "changeRole") {
        await api.updateMemberRole({
          headers,
          body: { organizationId, memberId, role: command.role },
        });
      } else {
        await api.removeMember({ headers, body: { organizationId, memberIdOrEmail: memberId } });
      }
      break;
    }
  }
  return {};
}
