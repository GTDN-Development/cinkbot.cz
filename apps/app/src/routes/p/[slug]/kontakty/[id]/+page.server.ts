import { error } from "@sveltejs/kit";
import { z } from "zod";
import { openCustomer } from "#lib/directory.remote.ts";
import { getCustomerBilling } from "#lib/invoices.remote.ts";
import type { PageServerLoad } from "./$types";
export { profileActions as actions } from "#lib/server/account-actions.ts";

export const load: PageServerLoad = async ({ params, parent, depends, url }) => {
  depends("app:customer");
  const { profile, report } = await parent();
  if (!z.uuid().safeParse(params.id).success) error(404, "Kontakt nebyl nalezen.");
  const organizationId = profile.id;
  const requested = url.searchParams.get("year");
  const year = requested && /^[1-9]\d{3}$/.test(requested) ? Number(requested) : report.year;
  const [customer, billing] = await Promise.all([
    openCustomer({ organizationId, id: params.id }),
    getCustomerBilling({ organizationId, customerId: params.id, year }),
  ]);
  return { customer, billing };
};
