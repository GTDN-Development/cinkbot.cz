import { error } from "@sveltejs/kit";
import { z } from "zod";
import { currentYear } from "@cinkbot/core/supplier";
import { linkPeriod, type PeriodSelection } from "#lib/dashboard/report.ts";
import { openCustomer } from "#lib/directory.remote.ts";
import { getCustomerBilling, getInvoiceActivity } from "#lib/invoices.remote.ts";
import type { PageServerLoad } from "./$types";
export { profileActions as actions } from "#lib/server/account-actions.ts";

// Existing annual rankings and bookmarks use ?year=... for the whole contact.
function annualPeriod(year: number | undefined): PeriodSelection | undefined {
  const current = currentYear();
  if (!year || year > current) return;
  if (year === current) return { period: "year" };
  if (year === current - 1) return { period: "previousYear" };
  return { from: year + "-01-01", to: year + "-12-31" };
}

export const load: PageServerLoad = async ({ params, parent, depends, url }) => {
  depends("app:customer");
  const { profile, report } = await parent();
  if (!z.uuid().safeParse(params.id).success) error(404, "Kontakt nebyl nalezen.");
  const organizationId = profile.id;
  const requested = url.searchParams.get("year");
  const year = requested && /^[1-9]\d{3}$/.test(requested) ? Number(requested) : undefined;
  const period = linkPeriod(url.searchParams) ?? annualPeriod(year) ?? report.period;
  const filters = { organizationId, customerId: params.id, ...period };
  const [customer, billing, activity] = await Promise.all([
    openCustomer({ organizationId, id: params.id }),
    getCustomerBilling({ organizationId, customerId: params.id, year: year ?? report.year }),
    getInvoiceActivity(filters),
  ]);
  return { customer, billing, activity, filters };
};
