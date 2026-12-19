import { signIn } from "#lib/server/account-actions.ts";
import { accountLoad } from "#lib/server/profiles.ts";

export const load = accountLoad("login");
export const actions = { signIn };
