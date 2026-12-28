import { fail } from "@sveltejs/kit";
import { z } from "zod";
import { signedQuery, continueOAuth } from "../../../lib/server/oauth-form.ts";
import { authRequest } from "../../../lib/server/credentials.ts";
import { beginVerification, needsVerification } from "../../../lib/server/email-challenge.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  await signedQuery(event);
};
export const actions: Actions = {
  default: async (event) => {
    const query = await signedQuery(event);
    const form = await event.request.formData();
    const email = String(form.get("email") ?? "")
      .trim()
      .toLowerCase()
      .slice(0, 254);
    const password = String(form.get("password") ?? "");
    if (!z.email().safeParse(email).success || password.length < 10 || password.length > 128) {
      return fail(400, { email, message: "Zkontrolujte svůj e-mail a heslo." });
    }
    const result = await authRequest(event, "sign-in/email", {
      email,
      password,
      oauth_query: query.toString(),
    });
    if (await needsVerification(result)) return beginVerification(event, email, { oauth: query });
    if (!result.ok)
      return fail(result.status === 429 ? 429 : result.status >= 500 ? 503 : 400, {
        email,
        message:
          result.status === 429
            ? "Příliš mnoho pokusů. Zkuste to za chvíli."
            : result.status >= 500
              ? "Služba je dočasně nedostupná. Zkuste to znovu."
              : "E-mail nebo heslo nesouhlasí.",
      });
    return continueOAuth(result);
  },
};
