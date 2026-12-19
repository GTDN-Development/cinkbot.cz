import { signOut, createBusiness } from "#lib/server/account-actions.ts";
import { accountLoad } from "#lib/server/profiles.ts";

export const load = accountLoad("create");
export const actions = { signOut, createBusiness };
