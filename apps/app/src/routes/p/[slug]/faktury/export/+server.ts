import { error } from "@sveltejs/kit";
import { listBusinesses } from "@cinkbot/core";
import { downloadInvoices } from "#lib/server/invoice-export.ts";
import { resolveBusiness } from "#lib/server/profiles.ts";
import { identity, services } from "#lib/server/services.ts";
import { jsonFields } from "#lib/server/tools.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ params, request, url }) => {
  if (request.headers.get("origin") !== url.origin) error(403, "Neplatný požadavek.");
  const current = await identity(request.headers);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  const profiles = await listBusinesses(services().db, current.user.id);
  const { id } = await resolveBusiness(profiles, params.slug);
  const input = await jsonFields(request).catch(() => error(400, "Neplatné nastavení exportu."));
  if ("organizationId" in input || typeof input.snapshot !== "string")
    error(400, "Neplatné nastavení exportu.");
  return downloadInvoices(
    current.actor,
    { ...input, organizationId: id },
    url.searchParams,
    request.signal
  );
};
