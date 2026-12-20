import { redirect } from "@sveltejs/kit";
import { viewHref } from "#lib/navigation.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = ({ params, url }) => {
  redirect(308, viewHref(params.slug, "customers") + url.search);
};
