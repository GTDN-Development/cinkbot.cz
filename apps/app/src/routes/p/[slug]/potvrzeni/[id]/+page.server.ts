import { error, fail } from "@sveltejs/kit";
import { z } from "zod";
import { decideRequest, execute, OperationError, reviewRequest } from "@cinkbot/core";
import { sendAccountEmail } from "@cinkbot/core/smtp";
import { profileActions } from "#lib/server/account-actions.ts";
import { identity, services } from "#lib/server/services.ts";
import { invitationPath, profileForAction } from "#lib/server/profiles.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load = (async ({ parent, params, request }) => {
  const { profile } = await parent();
  const current = await identity(request.headers);
  if (!current) error(401, "Přihlaste se znovu.");
  const review = await execute(services().db, current.actor, reviewRequest, {
    organizationId: profile.id,
    id: params.id,
  }).catch((cause) => {
    if (cause instanceof OperationError) return null;
    throw cause;
  });
  return { review };
}) satisfies PageServerLoad;

export const actions = {
  ...profileActions,
  async decide(event) {
    const data = await event.request.formData();
    const profile = await profileForAction(event, data.get("organizationId"));
    const current = await identity(event.request.headers);
    if (!current || current.user.id !== data.get("userId")) error(403, "Přihlaste se znovu.");
    const choice = data.get("decision");
    const id = event.params.id;
    if ((choice !== "approve" && choice !== "reject") || !z.uuid().safeParse(id).success)
      error(400, "Neplatná žádost.");
    const { db, auth, origin } = services();
    const approve = choice === "approve";
    const action = "decide";
    try {
      const { invitation } = await decideRequest(
        db,
        current.actor,
        auth,
        event.request.headers,
        { organizationId: profile.id, id, approve },
        String(data.get("password") ?? "")
      );
      if (invitation) {
        const { invite, email, role, name } = invitation;
        const url = new URL(invitationPath(invite), origin).href;
        const sent = await sendAccountEmail({
          kind: "invite",
          email,
          role,
          organization: name,
          url,
        }).then(
          () => true,
          () => false
        );
        if (!sent)
          return {
            action,
            done: "Pozvánka je vytvořená, ale e-mail se nepodařilo odeslat. Odkaz najdete v nastavení týmu.",
          };
      }
      return {
        action,
        done: !approve
          ? "Žádost jste zamítli."
          : invitation
            ? "Pozvánku jsme odeslali."
            : "Změna je uložená.",
      };
    } catch (cause) {
      if (cause instanceof OperationError && cause.code === "rate_limited")
        return fail(429, { action, problem: "Příliš mnoho pokusů. Počkejte pět minut." });
      if (cause instanceof OperationError && cause.code === "access_denied")
        return fail(403, { action, problem: "Zkontrolujte heslo a svůj přístup k profilu." });
      return fail(409, {
        action,
        problem:
          "Změnu se nepodařilo potvrdit. Zkontrolujte aktuální nastavení a vyžádejte si nový návrh.",
      });
    }
  },
} satisfies Actions;
