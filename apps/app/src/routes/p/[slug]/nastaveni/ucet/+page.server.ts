import { redirect } from "@sveltejs/kit";
import { viewHref } from "#lib/navigation.ts";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ parent }) => {
  const { profile } = await parent();
  redirect(303, viewHref(profile.slug, "account"));
};
