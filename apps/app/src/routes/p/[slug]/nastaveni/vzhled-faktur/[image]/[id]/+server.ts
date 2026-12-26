import { error } from "@sveltejs/kit";
import { listBusinesses } from "@cinkbot/core";
import { loadLogo } from "@cinkbot/core/logos";
import { resolveBusiness } from "#lib/server/profiles.ts";
import { identity, services } from "#lib/server/services.ts";
import { getSupplierSettings } from "#lib/supplier.remote.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ request, params }) => {
  const current = await identity(request.headers);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  const profiles = await listBusinesses(services().db, current.user.id);
  const { id } = await resolveBusiness(profiles, params.slug);
  const { appearance } = await getSupplierSettings({ organizationId: id });
  const imageId =
    params.image === "logo"
      ? appearance.logoId
      : params.image === "razitko"
        ? appearance.stampId
        : null;
  if (!imageId || params.id !== imageId) error(404, "Obrázek není dostupný.");
  const png = await loadLogo(id, imageId, request.signal).catch(() =>
    error(503, "Obrázek nelze načíst.")
  );
  return new Response(new Uint8Array(png), {
    headers: { "content-type": "image/png", "cache-control": "private, no-store" },
  });
};
