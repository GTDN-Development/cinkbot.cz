import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { member, session } from "@cinkbot/db";
import { createAuth, type Auth } from "./auth.ts";
import { businessInput, defineOperation, id, OperationError, role } from "./operations.ts";

export function changeMembership(
  auth: Auth,
  headers: Headers,
  nextRole: "clerk" | "accountant" | null
) {
  return defineOperation({
    name: nextRole ? "change_member_role" : "remove_member",
    description: "Change a team member's role or remove their access to this profile.",
    permission: "team:manage",
    kind: "write",
    input: businessInput.extend({ memberId: id }),
    output: z.object({ id }),
    async run(context, { organizationId, memberId }) {
      const { tx } = context;
      const [target] = await tx
        .select({ targetUserId: member.userId, previousRole: member.role })
        .from(member)
        .where(and(eq(member.id, memberId), eq(member.organizationId, organizationId)))
        .for("update");
      if (!target || target.previousRole === "owner") throw new OperationError("access_denied");

      // Bind Better Auth to the operation's transaction. Its member hooks receive
      // the target user, while execute() records the owner from the verified session.
      const { api } = createAuth(tx, auth.options.baseURL, auth.options.secret);
      if (nextRole) {
        const updated = await api.updateMemberRole({
          headers,
          body: { organizationId, memberId, role: nextRole },
        });
        // The adapter's return type only lists its built-in roles. Validate the
        // actual plugin result against the roles configured for this application.
        if (updated.id !== memberId || role.safeParse(updated.role).data !== nextRole)
          throw new OperationError("conflict");
      } else {
        const removed = await api.removeMember({
          headers,
          body: { organizationId, memberIdOrEmail: memberId },
        });
        if (removed.member.id !== memberId) throw new OperationError("conflict");
        // The installed plugin clears the caller's selection only on self-removal.
        await tx
          .update(session)
          .set({ activeOrganizationId: null })
          .where(
            and(
              eq(session.userId, target.targetUserId),
              eq(session.activeOrganizationId, organizationId)
            )
          );
      }
      context.membershipChange = { ...target, nextRole };
      return { id: memberId };
    },
  });
}

// Both a direct invitation and a reviewed proposal take the profile write
// lock before Better Auth checks for an existing invitation.
export function inviteMember(auth: Auth, headers: Headers) {
  return defineOperation({
    name: "invite_member",
    description: "Create a pending invitation for a non-owner role.",
    permission: "team:manage",
    kind: "write",
    input: businessInput.extend({ email: z.email().max(254), role: role.exclude(["owner"]) }),
    output: z.object({ invite: id }),
    async run({ tx }, body) {
      const { api } = createAuth(tx, auth.options.baseURL, auth.options.secret);
      const result = await api.createInvitation({ headers, body });
      return { invite: result.id };
    },
  });
}
