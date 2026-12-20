import { redirect } from "@sveltejs/kit";
import { z } from "zod";
import { customerHref } from "#lib/navigation.ts";
import type { PageServerLoad } from "./$types";
export { profileActions as actions } from "#lib/server/account-actions.ts";

// Older dashboard links opened the contact editor over the directory.
export const load: PageServerLoad = async ({ url, parent }) => {
  const id = z.uuid().safeParse(url.searchParams.get("record"));
  if (id.success) {
    const { profile } = await parent();
    redirect(303, customerHref(profile.slug, id.data));
  }
};
