import { command, query } from "$app/server";
import { listGrants, revokeGrant } from "@cinkbot/core";
import { read, write } from "./server/run.ts";

export const getConnections = query(listGrants.input, (input) => read(listGrants, input));
export const revokeConnection = command(revokeGrant.input, (input) => write(revokeGrant, input));
