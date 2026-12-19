import { signUp } from "#lib/server/account-actions.ts";
import { accountLoad } from "#lib/server/profiles.ts";

export const load = accountLoad("register");
export const actions = { signUp };
