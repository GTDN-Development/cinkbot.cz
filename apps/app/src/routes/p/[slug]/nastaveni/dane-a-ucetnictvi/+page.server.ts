import { fail, redirect } from "@sveltejs/kit";
import { accountingPreferences } from "@cinkbot/core/accounting";
import { getAccountingSettings, saveAccountingSettings } from "#lib/accounting.remote.ts";
import { getSupplierSettings } from "#lib/supplier.remote.ts";
import { profileActions } from "#lib/server/account-actions.ts";
import { profileForAction } from "#lib/server/profiles.ts";
import { viewHref } from "#lib/navigation.ts";
import { saveErrors } from "#lib/supplier-form.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load = (async ({ parent, url }) => {
  const { profile } = await parent();
  const input = { organizationId: profile.id };
  const [preferences, supplier] = await Promise.all([
    getAccountingSettings(input),
    getSupplierSettings(input),
  ]);
  return {
    preferences,
    vatStatus: supplier.vatStatus,
    saved: url.searchParams.get("saved") === "1",
  };
}) satisfies PageServerLoad;

export const actions = {
  ...profileActions,
  saveAccounting: async (event) => {
    const form = await event.request.formData();
    const { id: organizationId, slug } = await profileForAction(event, form.get("organizationId"));
    const method = form.get("method") || null;
    const parsed = accountingPreferences.safeParse({
      organizationId,
      version: Number(form.get("version") || NaN),
      method,
      band: method === "flat-tax" && form.get("band") ? Number(form.get("band")) : null,
      format: form.get("format"),
    });
    if (!parsed.success)
      return fail(400, { action: "saveAccounting", error: saveErrors.invalid_input });
    const result = await saveAccountingSettings(parsed.data);
    if (!result.ok)
      return fail(result.reason === "conflict" ? 409 : 403, {
        action: "saveAccounting",
        error: saveErrors[result.reason],
      });
    redirect(303, viewHref(slug, "accounting") + "?saved=1");
  },
} satisfies Actions;
