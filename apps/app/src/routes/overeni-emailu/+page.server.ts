import { challengeLoad, confirmCode, resend } from "#lib/server/email-challenge.ts";

export const load = challengeLoad("verify");
export const actions = { confirm: confirmCode("verify"), resend: resend("verify") };
