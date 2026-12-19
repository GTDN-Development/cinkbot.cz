import { signIn, signOut, acceptInvitation } from "#lib/server/account-actions.ts";
import { accountLoad } from "#lib/server/profiles.ts";

export const load = accountLoad("invite");
export const actions = { signIn, signOut, acceptInvitation };
