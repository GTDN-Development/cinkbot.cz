import { error } from "@sveltejs/kit";
import { readBusinessAvatar } from "@cinkbot/core";
import { identity, services } from "#lib/server/services.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ request, params }) => {
  const current = await identity(request.headers);
  if (!current) error(404);
  const bytes = await readBusinessAvatar(services().db, current.user.id, params.id);
  if (!bytes) error(404);
  return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/webp" } });
};
