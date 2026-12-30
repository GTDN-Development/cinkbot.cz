import { createHmac } from "node:crypto";
import { error, redirect, type RequestEvent } from "@sveltejs/kit";
import { businessBySlug, listBusinesses, readInvitationPreview } from "@cinkbot/core";
import { resolveView, viewHref } from "../navigation.ts";
import { identity, services } from "./services.ts";
import { registrationSiteKey } from "./turnstile.ts";

export function invitationPath(value: unknown) {
  return typeof value === "string" && /^[\w-]{16,128}$/.test(value) ? "/pozvanka/" + value : "/";
}

const filterKeys = ["search", "archived", "limit", "offset", "record"];

function pick(query: URLSearchParams, keys: string[]) {
  const result = new URLSearchParams();
  for (const key of keys) {
    const value = query.get(key);
    if (value) result.set(key, value);
  }
  return result;
}

function legacyBookmark(query: URLSearchParams) {
  if (!query.get("business") && !query.get("view") && query.get("new") !== "1") return null;
  return "/?" + pick(query, ["business", "view", "new", ...filterKeys]);
}

// Only resume a local application page after sign-in.
export function returnPath(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  try {
    const target = new URL(value, "https://app.invalid");
    if (target.origin !== "https://app.invalid") return null;
    if (target.pathname === "/") return legacyBookmark(target.searchParams);
    if (!/^\/(p\/|novy-profil(?:\/|$))/.test(target.pathname)) return null;
    return target.pathname + target.search;
  } catch {
    return null;
  }
}

export function requireSignIn(url: URL): never {
  const next = new URLSearchParams({ next: url.pathname + url.search });
  redirect(303, "/?" + next);
}

type Business = Awaited<ReturnType<typeof listBusinesses>>[number];

// This browser preference only selects among current memberships. Never store
// a readable name or ID, or let a bookmark or a background tab change it.
async function profilePreference(userId: string) {
  const { secret } = await services().auth.$context;
  const token = (id?: string) =>
    createHmac("sha256", secret)
      .update(JSON.stringify(["last-profile", userId, id]))
      .digest("base64url");
  return { name: "cb-profile-" + token(), token };
}

export function requireBusiness(business: Business | undefined) {
  if (!business) error(404, "Fakturační profil nebyl nalezen nebo k němu nemáte přístup.");
  return business;
}

export async function resolveBusiness(businesses: Business[], slug: string | undefined) {
  return requireBusiness(await businessBySlug(services().db, businesses, slug));
}

export async function profileForAction(event: RequestEvent, id: FormDataEntryValue | null) {
  const current = await identity(event.request.headers);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  const businesses = await listBusinesses(services().db, current.user.id);
  return resolveBusiness(
    businesses.filter((business) => business.id === id),
    event.params.slug
  );
}

export async function goToBusiness({ request, cookies }: RequestEvent, id: string, view?: string) {
  const current = await identity(request.headers);
  if (!current) redirect(303, "/");
  const businesses = await listBusinesses(services().db, current.user.id);
  const business = requireBusiness(businesses.find((item) => item.id === id));
  const preference = await profilePreference(current.user.id);
  cookies.set(preference.name, preference.token(business.id), {
    path: "/",
    httpOnly: true,
    secure: services().origin.startsWith("https:"),
    sameSite: "lax",
    maxAge: 31_536_000,
  });
  redirect(303, viewHref(business.slug, resolveView(view ?? null, business.role === "owner")));
}

// Retain list state on old bookmarks, without carrying form actions or routing parameters forward.
function legacyTarget(profile: Business, query: URLSearchParams) {
  if (query.get("new") === "1") return "/novy-profil/" + encodeURIComponent(profile.slug);
  const view = resolveView(query.get("view") || "overview", profile.role === "owner");
  const path = viewHref(profile.slug, view);
  if (view !== "customers" && view !== "catalog") return path;
  const filters = pick(query, filterKeys);
  return filters.size ? path + "?" + filters : path;
}

export function accountLoad(mode: "login" | "register" | "invite" | "create") {
  return async ({ request, url, params, cookies }: RequestEvent) => {
    const query = url.searchParams;
    if (mode === "login") {
      const token = query.get("invite");
      if (query.get("register") === "1") {
        redirect(
          303,
          token && invitationPath(token) !== "/" ? "/registrace/" + token : "/registrace"
        );
      }
      if (token) redirect(303, invitationPath(token));
    }
    const invite = params.invite ?? null;
    if (invite && invitationPath(invite) === "/") error(404, "Pozvánka nebyla nalezena.");
    const current = await identity(request.headers);
    const next =
      returnPath(query.get("next")) ??
      (!current && mode === "login" ? legacyBookmark(query) : null);
    let profile = null;
    if (current && mode === "register")
      redirect(303, invite ? invitationPath(invite) : (next ?? "/"));
    if (mode === "create" && !current) requireSignIn(url);
    if (current && !invite) {
      if (mode === "login" && next) redirect(303, next);
      const businesses = await listBusinesses(services().db, current.user.id);
      const id = mode === "login" ? query.get("business") : null;
      let selected = params.slug
        ? await resolveBusiness(businesses, params.slug)
        : id
          ? requireBusiness(businesses.find((item) => item.id === id))
          : businesses.find((item) => item.id === current.active);
      if (!selected && businesses.length > 1) {
        const preference = await profilePreference(current.user.id);
        const saved = cookies.get(preference.name);
        if (saved) selected = businesses.find((item) => preference.token(item.id) === saved);
      }
      selected ??= businesses[0];
      if (mode === "login")
        redirect(303, selected ? legacyTarget(selected, query) : "/novy-profil");
      if (selected && params.slug && selected.slug !== params.slug)
        redirect(303, "/novy-profil/" + encodeURIComponent(selected.slug) + url.search);
      if (selected) profile = { slug: selected.slug };
    }
    return {
      user: current?.user ?? null,
      recovered: (mode === "login" || mode === "invite") && query.get("heslo") === "obnoveno",
      register: mode === "register",
      turnstileSiteKey: mode === "register" ? registrationSiteKey() : undefined,
      invite,
      requiresVerification: !!invite && current?.emailVerified === false,
      preview:
        current?.emailVerified && invite
          ? await readInvitationPreview(services().auth, request.headers, invite)
          : null,
      profile,
      next,
    };
  };
}
