import { fail, redirect } from "@sveltejs/kit";
import { updateProfileSlug } from "@cinkbot/core";
import { viewHref } from "#lib/navigation.ts";
import { profileActions } from "#lib/server/account-actions.ts";
import { profileForAction } from "#lib/server/profiles.ts";
import { write } from "#lib/server/run.ts";
import { saveSettings } from "#lib/server/supplier-form.ts";
import type { Actions } from "./$types";
export { supplierPanel as load } from "#lib/server/profile-pages.ts";

export const actions = {
  ...profileActions,
  saveSettings,
  async changeAddress(event) {
    const form = await event.request.formData();
    const profile = await profileForAction(event, form.get("organizationId"));
    const address = String(form.get("slug") ?? "");
    const result = await write(updateProfileSlug, {
      organizationId: profile.id,
      expectedSlug: event.params.slug,
      slug: address,
    });
    if (result.ok) redirect(303, viewHref(result.record.slug, "supplier"));
    const errors = {
      duplicate: "Tato adresa je už obsazená. Zvolte jinou.",
      conflict: "Adresa se mezitím změnila. Obnovte stránku a zkuste to znovu.",
      invalid_input: "Zadejte nejvýše 64 znaků. Pomlčky mohou být jen mezi slovy.",
      access_denied: "Adresu může měnit jen vlastník profilu.",
      rate_limited: "Příliš mnoho požadavků. Zkuste to později.",
      not_found: "Profil se nepodařilo najít.",
    };
    const status = {
      duplicate: 409,
      conflict: 409,
      invalid_input: 400,
      access_denied: 403,
      rate_limited: 429,
      not_found: 404,
    };
    return fail(status[result.reason], {
      action: "changeAddress",
      address: address.slice(0, 64),
      addressError: errors[result.reason],
    });
  },
} satisfies Actions;
