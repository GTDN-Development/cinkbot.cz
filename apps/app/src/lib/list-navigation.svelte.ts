import type { RemoteQuery } from "$app/server";
import { navigating } from "$app/state";
import { untrack } from "svelte";
import { regexes } from "zod/v4/core";
import { findCatalogItems, findCustomers } from "./directory.remote.ts";
import { directoryFilters } from "./directory/filters.ts";
import { getInvoices } from "./invoices.remote.ts";
import { getInvoiceTags } from "./invoice-tags.remote.ts";
import { invoiceFilters } from "./invoices/list-filters.ts";
import { viewRouteId } from "./navigation.ts";
import type { WorkspaceData } from "./workspace.ts";

const uuid = regexes.uuid();

type ListRequest = Pick<RemoteQuery<unknown>, "refresh">;

// Start the same remote queries the destination consumes, while SvelteKit loads
// its code and rechecks the profile. Never speculate on hover or across profiles.
export function preloadLists(data: () => WorkspaceData) {
  let started: Promise<void> | undefined;
  let identity: string | undefined;
  // SvelteKit may evict an unreferenced query before the user switches back.
  // Keep the proxies for at most one hop. Every visit still fetches fresh data.
  const recent = new Map<string, ListRequest[]>();
  $effect(() => {
    const { user, profile } = data();
    const scope = [user.id, profile.id, profile.role].join(":");
    if (identity !== scope) {
      identity = scope;
      recent.clear();
    }
    const { from, to, complete } = navigating;
    if (!from || !to?.params || from.url.pathname === to.url.pathname || started === complete)
      return;
    started = undefined;
    for (const path of recent.keys()) if (path !== from.url.pathname) recent.delete(path);
    if (to.params.slug !== profile.slug || from.params?.slug !== profile.slug) return;
    const organizationId = profile.id;
    const route = to.route.id;
    const params = to.url.searchParams;
    const start = (...requests: ListRequest[]) => {
      recent.set(to.url.pathname, requests);
      started = complete;
      for (const request of requests) void request.refresh().catch(() => {});
    };
    untrack(() => {
      if (route === viewRouteId("customers") || route === viewRouteId("catalog")) {
        const { search, archived, offset, limit } = directoryFilters(params);
        const query = route === viewRouteId("customers") ? findCustomers : findCatalogItems;
        start(query({ organizationId, search, archived, offset, limit }));
      } else if (route === viewRouteId("invoices") || route === "/p/[slug]/kontakty/[id]") {
        // PostgreSQL returns UUIDs in lowercase, including for uppercase bookmarks.
        const customerId = to.params?.id?.toLowerCase();
        if (customerId !== undefined && !uuid.test(customerId)) return;
        const { status, sort, direction, tag, search, offset, limit } = invoiceFilters(
          params,
          !!customerId
        );
        start(
          getInvoices({
            organizationId,
            customerId,
            status,
            sort,
            direction,
            tag,
            search,
            offset,
            limit,
          }),
          getInvoiceTags({ organizationId })
        );
      }
    });
  });
  // Only the destination of this exact navigation can skip its initial refresh.
  return () => !!started && navigating.complete === started;
}
