import { redirect } from "@sveltejs/kit";
import { notificationFilter, notificationPageSize } from "@cinkbot/core/notifications";
import { getNotifications } from "#lib/notifications.remote.ts";
import type { PageServerLoad } from "./$types";
export { profileActions as actions } from "#lib/server/account-actions.ts";

export const load = (async ({ parent, url, depends }) => {
  const { profile, testTransactions } = await parent();
  depends("app:notifications");
  const parsed = notificationFilter.safeParse(url.searchParams.get("filter")).data;
  const filter = parsed === "payment" && !testTransactions ? "all" : (parsed ?? "all");
  const start = Number(url.searchParams.get("offset"));
  const offset =
    Number.isInteger(start) &&
    start > 0 &&
    start <= 2147483647 &&
    start % notificationPageSize === 0
      ? start
      : 0;
  const list = await getNotifications({ organizationId: profile.id, filter, offset });
  if (offset && !list.items.length)
    redirect(303, url.pathname + (filter === "all" ? "" : "?filter=" + filter));
  return { list, filter, offset };
}) satisfies PageServerLoad;
