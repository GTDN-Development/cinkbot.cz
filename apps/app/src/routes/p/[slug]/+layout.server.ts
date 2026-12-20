import { error, redirect } from "@sveltejs/kit";
import { listBusinesses } from "@cinkbot/core";
import { getBusinessProfile } from "#lib/business.remote.ts";
import { resolveView, routeView, viewHref } from "#lib/navigation.ts";
import { resolveBusiness, requireSignIn } from "#lib/server/profiles.ts";
import { identity, services } from "#lib/server/services.ts";
import type { LayoutServerLoad } from "./$types";

export const load = (async ({ request, route, url, params, depends }) => {
  depends("app:profiles");
  const current = await identity(request.headers);
  if (!current) requireSignIn(url);
  const businesses = await listBusinesses(services().db, current.user.id);
  // A stale or inaccessible URL must never fall back to a different profile.
  const selected = await resolveBusiness(businesses, params.slug);
  if (selected.slug !== params.slug) {
    const path = url.pathname.replace(/^\/p\/[^/]+/, viewHref(selected.slug, "overview"));
    redirect(303, path + url.search);
  }
  const profile = await getBusinessProfile({ organizationId: selected.id });
  const view =
    route.id === "/p/[slug]/nastaveni"
      ? resolveView(null, profile.role === "owner")
      : routeView(route.id);
  if (!view) error(404, "Stránka nebyla nalezena.");
  const allowed = resolveView(view, profile.role === "owner");
  if (view !== allowed) redirect(303, viewHref(selected.slug, allowed));
  return { user: current.user, businesses, profile: { ...profile, slug: selected.slug }, view };
}) satisfies LayoutServerLoad;
