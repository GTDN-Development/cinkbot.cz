import { challengeLoad, confirmCode, resend } from "#lib/server/email-challenge.ts";

export const load = challengeLoad("reset");
export const actions = { confirm: confirmCode("reset"), resend: resend("reset") };
