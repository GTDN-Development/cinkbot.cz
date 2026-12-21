import { redirect } from "@sveltejs/kit";
import { bankPageSize, bankStatus } from "@cinkbot/core/bank";
import { getBankTransactions } from "#lib/bank.remote.ts";
import type { PageServerLoad } from "./$types";
export { profileActions as actions } from "#lib/server/account-actions.ts";

export const load = (async ({ parent, url, depends }) => {
  const { profile } = await parent();
  depends("app:bank");
  const status = bankStatus.safeParse(url.searchParams.get("status")).data;
  const start = Number(url.searchParams.get("offset"));
  const offset =
    Number.isInteger(start) && start > 0 && start <= 2147483647 && start % bankPageSize === 0
      ? start
      : 0;
  const list = await getBankTransactions({ organizationId: profile.id, status, offset });
  if (offset && !list.items.length)
    redirect(303, url.pathname + (status ? "?status=" + status : ""));
  return { list, status, offset };
}) satisfies PageServerLoad;
