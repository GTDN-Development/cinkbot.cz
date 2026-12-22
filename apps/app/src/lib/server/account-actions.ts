import { fail, redirect, type RequestEvent } from "@sveltejs/kit";
import { isAPIError } from "better-auth/api";
import { z } from "zod";
import { manageOrganization, OperationError, type organizationCommand } from "@cinkbot/core";
import { authRequest } from "./credentials.ts";
import { beginVerification, needsVerification } from "./email-challenge.ts";
import { sendAccountEmail } from "@cinkbot/core/smtp";
import { services } from "./services.ts";
import { verifyRegistration } from "./turnstile.ts";
import { goToBusiness, invitationPath, returnPath, profileForAction } from "./profiles.ts";
import { routeView } from "../navigation.ts";
import type { Feedback } from "../feedback.ts";

type OrganizationAction = z.output<typeof organizationCommand>["action"];
function invalid(
  action: string,
  error: string,
  values: Pick<Feedback, "email" | "name" | "field" | "role"> = {},
  status = 400
) {
  return fail<Feedback>(status, { action, error, ...values });
}

async function authenticate(event: RequestEvent, action: "signUp" | "signIn" | "signOut") {
  const data = await event.request.formData();
  const email = String(data.get("email") ?? "")
    .trim()
    .toLowerCase()
    .slice(0, 255);
  const name = String(data.get("name") ?? "")
    .trim()
    .slice(0, 101);
  const password = String(data.get("password") ?? "");
  if (action !== "signOut") {
    if (!z.email().max(254).safeParse(email).success) {
      return invalid(action, "Zadejte platný e-mail.", { email, name, field: "email" });
    }
    if (action === "signUp" && (!name || name.length > 100)) {
      return invalid(action, "Zadejte jméno do 100 znaků.", { email, name, field: "name" });
    }
    if (password.length < 10 || password.length > 128) {
      return invalid(action, "Heslo musí mít 10 až 128 znaků.", { email, name, field: "password" });
    }
  }
  if (action === "signUp") {
    const check = await verifyRegistration(data);
    if (check === "unavailable") {
      return invalid(
        action,
        "Ověření je dočasně nedostupné. Zkuste to později.",
        { email, name },
        503
      );
    }
    if (check === "rejected") {
      return invalid(action, "Ověření se nezdařilo. Zkuste to prosím znovu.", { email, name });
    }
  }
  const response =
    action === "signOut"
      ? await authRequest(event, "sign-out", {})
      : action === "signUp"
        ? await authRequest(event, "sign-up/email", { name, email, password })
        : await authRequest(event, "sign-in/email", { email, password });
  const { status } = response;
  if (action === "signUp" && response.ok) {
    const { user } = await response.json();
    return beginVerification(event, email, {
      registrationId: user.id,
      next: returnPath(data.get("next")),
    });
  }
  if (action === "signIn" && (await needsVerification(response))) {
    return beginVerification(event, email, { next: returnPath(data.get("next")) });
  }
  if (status >= 400) {
    const message =
      status === 429
        ? "Příliš mnoho pokusů. Počkejte chvíli a zkuste to znovu."
        : status >= 500
          ? "Služba je dočasně nedostupná. Zkuste to znovu."
          : action === "signUp"
            ? "Účet se nepodařilo vytvořit. Pokud už účet máte, přihlaste se."
            : action === "signIn"
              ? "E-mail nebo heslo nesouhlasí."
              : "Odhlášení se nezdařilo.";
    return invalid(action, message, { email, name }, status);
  }
  if (event.params.invite) redirect(303, invitationPath(event.params.invite));
  redirect(303, action === "signOut" ? "/" : (returnPath(data.get("next")) ?? "/"));
}

function organizationAction(action: OrganizationAction) {
  return async (event: RequestEvent) => {
    const { request } = event;
    const form = Object.fromEntries(await request.formData());
    const { db, auth, origin } = services();
    if (action === "acceptInvitation" && form.invite !== event.params.invite) {
      return invalid(action, "Pozvánka není platná.");
    }
    const profile =
      action !== "switchBusiness" && action !== "createBusiness" && action !== "acceptInvitation"
        ? await profileForAction(event, form.organizationId)
        : null;
    try {
      const result = await manageOrganization({ db, auth }, request.headers, {
        ...form,
        action,
      });
      if (result.organizationId) {
        const previous = action === "switchBusiness" ? routeView(event.route.id) : undefined;
        const view =
          action === "createBusiness" ? "setup" : previous === "setup" ? "overview" : previous;
        return goToBusiness(request.headers, result.organizationId, view);
      }
      if (result.invite && result.email && result.role && profile) {
        const invitationUrl = new URL(invitationPath(result.invite), origin).href;
        // The invitation already exists even when SMTP is unavailable.
        const invitationSent = await sendAccountEmail({
          kind: "invite",
          email: result.email,
          role: result.role,
          organization: profile.name,
          url: invitationUrl,
        }).then(
          () => true,
          () => false
        );
        return {
          action,
          email: result.email,
          invitationUrl,
          invitationSent,
        } satisfies Feedback;
      }
    } catch (cause) {
      if (
        action === "inviteMember" &&
        ((cause instanceof OperationError && cause.code === "invalid_input") ||
          (isAPIError(cause) && cause.statusCode === 400))
      ) {
        const role = form.role;
        if (role !== "accountant" && role !== "clerk") return invalid(action, "Vyberte roli.");
        return invalid(
          action,
          "Zkontrolujte e-mail a ověřte, že uživatel už nemá přístup nebo pozvánku.",
          {
            field: "email",
            email: String(form.email ?? "").slice(0, 254),
            role,
          }
        );
      }
      if (cause instanceof OperationError) {
        if (action === "createBusiness" && cause.code === "invalid_input") {
          return invalid(action, "Zadejte jméno nebo název do 100 znaků.", {
            field: "name",
            name: String(form.name ?? "").slice(0, 100),
          });
        }
        return cause.code === "invalid_input"
          ? invalid(action, "Zkontrolujte zadané údaje.")
          : invalid(action, "Tato akce není dostupná.", {}, 403);
      }
      if (!isAPIError(cause)) throw cause;
      if (cause.statusCode === 401) redirect(303, invitationPath(form.invite));
      if (action === "acceptInvitation") {
        return invalid(action, "Pozvánka už neplatí nebo je určená pro jiný e-mail.");
      }
      return invalid(
        action,
        "Změnu se nepodařilo provést. Ověřte svůj přístup k profilu.",
        {},
        403
      );
    }
    if (action === "changeRole") return { action, success: "Role byla změněna." };
    if (action === "removeMember") return { action, success: "Přístup byl odebrán." };
    if (action === "cancelInvitation") return { action, success: "Pozvánka byla zrušena." };

    redirect(303, "/");
  };
}

export const signIn = (event: RequestEvent) => authenticate(event, "signIn");
export const signUp = (event: RequestEvent) => authenticate(event, "signUp");
export const signOut = (event: RequestEvent) => authenticate(event, "signOut");
export const createBusiness = organizationAction("createBusiness");
export const acceptInvitation = organizationAction("acceptInvitation");

export const profileActions = {
  signOut,
  switchBusiness: organizationAction("switchBusiness"),
};

export const teamActions = {
  ...profileActions,
  inviteMember: organizationAction("inviteMember"),
  changeRole: organizationAction("changeRole"),
  removeMember: organizationAction("removeMember"),
  cancelInvitation: organizationAction("cancelInvitation"),
};
