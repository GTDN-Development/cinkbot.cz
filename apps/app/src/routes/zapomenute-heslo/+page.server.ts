import { challengeLoad, forgotPassword } from "#lib/server/email-challenge.ts";

export const load = challengeLoad("forgot");
export const actions = { request: forgotPassword };
