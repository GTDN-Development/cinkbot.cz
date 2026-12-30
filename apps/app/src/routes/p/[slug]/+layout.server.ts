import { error, redirect } from "@sveltejs/kit";
import { bankMailDomain, listBusinesses, testTransactionsEnabled } from "@cinkbot/core";
import { measureRead, readIdentity } from "#lib/server/read-request.ts";
import { resolveView, routeView, viewHref } from "#lib/navigation.ts";
import { resolveBusiness, requireSignIn } from "#lib/server/profiles.ts";
import { services } from "#lib/server/services.ts";
import { reportSettings } from "#lib/dashboard/report.ts";
import type { LayoutServerLoad } from "./$types";

export const load = (async ({ request, route, url, params, depends, cookies }) => {
  depends("app:profiles");
  const current = await readIdentity(request);
  if (!current) requireSignIn(url);
  const businesses = await measureRead(request, "profiles", () =>
    listBusinesses(services().db, current.user.id)
  );
  // A stale or inaccessible URL must never fall back to a different profile.
  const selected = await resolveBusiness(businesses, params.slug);
  if (selected.slug !== params.slug) {
    const path = url.pathname.replace(/^\/p\/[^/]+/, viewHref(selected.slug, "overview"));
    redirect(303, path + url.search);
  }
  // The membership query already returned the name and current role for this profile.
  const { id, name, role, slug, avatarId, profileColor } = selected;
  const routeId = route.id;
  const view =
    routeId === "/p/[slug]/nastaveni" ? resolveView(null, role === "owner") : routeView(routeId);
  const testTransactions = role === "owner" && testTransactionsEnabled();
  const bankMail = role === "owner" && !!bankMailDomain();
  const bankMatching = testTransactions || bankMail;
  if (!view || (view === "matching" && !bankMatching)) error(404, "Stránka nebyla nalezena.");
  const allowed = resolveView(view, role === "owner");
  if (view !== allowed) redirect(303, viewHref(selected.slug, allowed));
  return {
    user: current.user,
    report: reportSettings(
      cookies,
      current.user.id,
      id,
      routeId === "/p/[slug]/kontakty/[id]"
        ? "contact"
        : view === "customers" || view === "invoices"
          ? view
          : "overview",
      selected.defaults
    ),
    defaultTheme: selected.defaults?.theme,
    testTransactions,
    bankMail,
    bankMatching,
    // Render one set of rows. The hint is only for the first HTML response,
    // matchMedia takes over on hydration and when the viewport changes.
    compactHint:
      request.headers.get("sec-ch-ua-mobile") === "?1" ||
      /\bMobile\b/i.test(request.headers.get("user-agent") ?? ""),
    businesses,
    profile: { id, name, role, slug, avatarId, profileColor },
    view,
  };
}) satisfies LayoutServerLoad;
