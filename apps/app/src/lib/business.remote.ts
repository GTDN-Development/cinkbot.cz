import { getRequestEvent, query } from "$app/server";
import { error } from "@sveltejs/kit";
import { execute, OperationError, readBusinessProfile } from "@cinkbot/core";
import { identity, services } from "./server/services.ts";

export const getBusinessProfile = query(readBusinessProfile.input, async (input) => {
  const current = await identity(getRequestEvent().request.headers);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  try {
    return await execute(services().db, current.actor, readBusinessProfile, input);
  } catch (cause) {
    if (cause instanceof OperationError) error(403, "Tato firma není dostupná.");
    throw cause;
  }
});
