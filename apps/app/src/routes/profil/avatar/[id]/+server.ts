import { error } from "@sveltejs/kit";
import { readAvatar } from "@cinkbot/core/personal-profile";
import { identity, services } from "#lib/server/services.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ request, url }) => {
  const current = await identity(request.headers);
  if (!current || current.user.avatar !== url.pathname) error(404);
  const bytes = await readAvatar(services().db, current.user.id, url.pathname);
  if (!bytes) error(404);
  return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/webp" } });
};
