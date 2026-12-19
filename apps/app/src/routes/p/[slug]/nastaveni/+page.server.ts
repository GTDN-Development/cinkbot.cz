import { redirect } from "@sveltejs/kit";
import { viewHref } from "#lib/navigation.ts";
import type { PageServerLoad } from "./$types";

export const load = (async ({ parent }) => {
  const { profile } = await parent();
  redirect(303, viewHref(profile.slug, profile.role === "owner" ? "supplier" : "team"));
}) satisfies PageServerLoad;
