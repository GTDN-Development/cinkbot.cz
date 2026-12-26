import { onMount } from "svelte";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import { viewHref, viewRouteId, type View } from "./navigation.ts";
import type { WorkspaceData } from "./workspace.ts";
import { defaultPageSize, pageSizes, readPagination } from "./pagination.ts";

function preferenceKey({ user, profile }: WorkspaceData, route: string | null) {
  return ["cinkbot:page-size:v1", user.id, profile.id, route].join(":");
}

function savedSize(key: string) {
  try {
    const saved = Number(localStorage.getItem(key));
    return pageSizes.find((size) => size === saved && size !== defaultPageSize);
  } catch {
    return undefined;
  }
}

// Include the preference before SvelteKit preloads a list. A visit from the
// navigation then fetches just one page even when the size is non-default.
export function preferredViewHref(data: WorkspaceData, view: View) {
  const path = viewHref(data.profile.slug, view);
  if (!["customers", "invoices", "catalog", "recurring"].includes(view)) return path;
  const route = viewRouteId(view);
  const limit =
    page.route.id === route
      ? readPagination((page.shallow?.url ?? page.url).searchParams).limit
      : savedSize(preferenceKey(data, route));
  return limit && limit !== defaultPageSize ? path + "?limit=" + limit : path;
}

// Store only explicit choices. Visiting a shared URL must never overwrite
// the local preference or shift the first record on a bookmarked page.
export function rememberPageSize(anchor?: () => string) {
  const key = preferenceKey(page.data as WorkspaceData, page.route.id);
  const current = () => page.shallow?.url ?? page.url;

  onMount(() => {
    const target = new URL(current().href);
    if (target.searchParams.has("limit") || target.searchParams.has("offset")) return;
    const saved = savedSize(key);
    if (!saved) return;
    target.searchParams.set("limit", String(saved));
    void goto(target, { replace: true, reset: false, state: page.state });
  });

  return (size: number) => {
    const target = new URL(current().href);
    target.searchParams.delete("offset");
    target.searchParams.set("limit", String(size));
    target.hash = anchor?.() ?? "";
    try {
      localStorage.setItem(key, String(size));
    } catch {
      // The URL still works when local storage is unavailable.
    }
    void goto(target, { state: page.state });
  };
}
