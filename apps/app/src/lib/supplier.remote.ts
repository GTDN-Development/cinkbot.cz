import { command, getRequestEvent, query } from "$app/server";
import { error } from "@sveltejs/kit";
import {
  execute,
  OperationError,
  readSupplierSettings,
  updateSupplierSettings,
} from "@cinkbot/core";
import { LogoError } from "@cinkbot/core/logos";
import { identity, services } from "./server/services.ts";

async function actor() {
  const current = await identity(getRequestEvent().request.headers);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  return current.actor;
}

export const getSupplierSettings = query(readSupplierSettings.input, async (input) => {
  try {
    return await execute(services().db, await actor(), readSupplierSettings, input);
  } catch (cause) {
    if (cause instanceof OperationError) error(403, "Tento profil není dostupný.");
    throw cause;
  }
});

export const saveSupplierSettings = command(updateSupplierSettings.input, async (input) => {
  try {
    const settings = await execute(services().db, await actor(), updateSupplierSettings, input);
    return { ok: true, settings } as const;
  } catch (cause) {
    if (cause instanceof OperationError || cause instanceof LogoError)
      return { ok: false, reason: cause.code } as const;
    throw cause;
  }
});
