import { command, query } from "$app/server";
import { listGrants, mcpRegistrationEnabled, revokeGrant, updateGrant } from "@cinkbot/core";
import { read, write } from "./server/run.ts";
import { services } from "./server/services.ts";

export const getConnections = query(listGrants.input, async (input) => ({
  ...(await read(listGrants, input)),
  registrationEnabled: mcpRegistrationEnabled(services().origin),
}));
export const revokeConnection = command(revokeGrant.input, (input) => write(revokeGrant, input));
export const updateConnection = command(updateGrant.input, (input) => write(updateGrant, input));
