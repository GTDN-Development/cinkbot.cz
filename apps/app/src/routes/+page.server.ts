import { fail, redirect, type RequestEvent } from "@sveltejs/kit";
import { isAPIError } from "better-auth/api";
import { z } from "zod";
import {
  execute,
  listBusinesses,
  manageOrganization,
  OperationError,
  readTeam,
  readInvitationPreview,
  type organizationCommand,
} from "@cinkbot/core";
import { credentials } from "../lib/server/credentials.ts";
import { identity, services } from "../lib/server/services.ts";
import { getBusinessProfile } from "../lib/business.remote.ts";
import { resolveView, viewHref } from "../lib/navigation.ts";
import { getSupplierSettings } from "../lib/supplier.remote.ts";
import { saveSettings } from "../lib/server/supplier-form.ts";
import type { Actions, PageServerLoad } from "./$types";

function invitationToken(value: unknown) {
  return typeof value === "string" && /^[\w-]{16,128}$/.test(value) ? value : null;
}

function returnPath(invite: unknown) {
  const token = invitationToken(invite);
  return token ? "/?invite=" + encodeURIComponent(token) : "/";
}

export const load = (async ({ request, url, depends }) => {
  depends("app:profiles");
  const current = await identity(request.headers);
  const basics = {
    user: current?.user ?? null,
    invite: invitationToken(url.searchParams.get("invite")),
    register: url.searchParams.get("register") === "1",
    adding: url.searchParams.get("new") === "1",
  };
  const { db, auth } = services();
  const preview =
    current && basics.invite
      ? await readInvitationPreview(auth, request.headers, basics.invite)
      : null;
  const businesses = current && !basics.invite ? await listBusinesses(db, current.user.id) : [];
  // Keep the tab on its own business even if another tab changes the session default.
  const requested = url.searchParams.get("business");
  const selected =
    businesses.find((item) => item.id === requested) ??
    businesses.find((item) => item.id === current?.active) ??
    businesses[0];
  const view = resolveView(url.searchParams.get("view"), selected?.role === "owner");
  if (request.method === "GET" && !basics.adding && selected && requested !== selected.id) {
    redirect(303, viewHref(selected.id, view));
  }
  const profile = selected ? await getBusinessProfile({ organizationId: selected.id }) : null;
  const team =
    !basics.adding && view === "team" && profile?.role === "owner" && current
      ? await execute(db, current.actor, readTeam, { organizationId: profile.id })
      : { members: [], invitations: [] };
  const settings =
    !basics.adding && profile?.role === "owner" && ["supplier", "bank", "overview"].includes(view)
      ? await getSupplierSettings({ organizationId: profile.id })
      : null;
  const year = Number(
    new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Europe/Prague" }).format(new Date())
  );
  return {
    ...basics,
    businesses,
    profile,
    preview,
    ...team,
    view,
    settings,
    year,
    saved: url.searchParams.get("saved") === "1",
  };
}) satisfies PageServerLoad;

type OrganizationAction = z.output<typeof organizationCommand>["action"];
type Feedback = {
  action: string;
  error?: string;
  field?: "name" | "email" | "password";
  role?: "clerk" | "accountant";
  success?: string;
  invitationUrl?: string;
  email?: string;
  name?: string;
};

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
  const status =
    action === "signOut"
      ? await credentials(event, "sign-out", {})
      : action === "signUp"
        ? await credentials(event, "sign-up/email", { name, email, password })
        : await credentials(event, "sign-in/email", { email, password });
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
  redirect(303, returnPath(data.get("invite")));
}

function organizationAction(action: OrganizationAction) {
  return async ({ request, url }: RequestEvent) => {
    const form = await request.formData();
    const { db, auth, origin } = services();
    try {
      const result = await manageOrganization({ db, auth }, request.headers, {
        ...Object.fromEntries(form),
        action,
      });
      if (result.invite) {
        return {
          action,
          email: result.email,
          invitationUrl: new URL(returnPath(result.invite), origin).href,
        } satisfies Feedback;
      }
    } catch (cause) {
      if (
        action === "inviteMember" &&
        ((cause instanceof OperationError && cause.code === "invalid_input") ||
          (isAPIError(cause) && cause.statusCode === 400))
      ) {
        const role = form.get("role");
        if (role !== "accountant" && role !== "clerk") return invalid(action, "Vyberte roli.");
        return invalid(
          action,
          "Zkontrolujte e-mail a ověřte, že uživatel už nemá přístup nebo pozvánku.",
          {
            field: "email",
            email: String(form.get("email") ?? "").slice(0, 254),
            role,
          }
        );
      }
      if (cause instanceof OperationError) {
        if (action === "createBusiness" && cause.code === "invalid_input") {
          return invalid(action, "Zadejte jméno nebo název do 100 znaků.", {
            field: "name",
            name: String(form.get("name") ?? "").slice(0, 100),
          });
        }
        return cause.code === "invalid_input"
          ? invalid(action, "Zkontrolujte zadané údaje.")
          : invalid(action, "Tato akce není dostupná.", {}, 403);
      }
      if (!isAPIError(cause)) throw cause;
      if (cause.statusCode === 401) redirect(303, returnPath(form.get("invite")));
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
    if (action === "switchBusiness") {
      // Pin the chosen ID even when two tabs change the shared login's default at once.
      // The loader will adjust the view if the new membership has fewer permissions.
      redirect(
        303,
        viewHref(
          String(form.get("organizationId")),
          resolveView(url.searchParams.get("view"), true)
        )
      );
    }
    redirect(303, "/");
  };
}

export const actions = {
  saveSettings,
  signUp: (event) => authenticate(event, "signUp"),
  signIn: (event) => authenticate(event, "signIn"),
  signOut: (event) => authenticate(event, "signOut"),
  createBusiness: organizationAction("createBusiness"),
  switchBusiness: organizationAction("switchBusiness"),
  inviteMember: organizationAction("inviteMember"),
  changeRole: organizationAction("changeRole"),
  removeMember: organizationAction("removeMember"),
  cancelInvitation: organizationAction("cancelInvitation"),
  acceptInvitation: organizationAction("acceptInvitation"),
} satisfies Actions;
