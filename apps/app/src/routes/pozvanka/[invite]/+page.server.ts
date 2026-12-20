import { signIn, signOut, acceptInvitation } from "#lib/server/account-actions.ts";
import { accountLoad } from "#lib/server/profiles.ts";
import { verifyInvitationEmail } from "#lib/server/email-challenge.ts";

export const load = accountLoad("invite");
export const actions = { signIn, signOut, acceptInvitation, verifyInvitationEmail };
