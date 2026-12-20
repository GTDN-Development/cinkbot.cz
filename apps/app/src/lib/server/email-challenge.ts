import { fail, redirect, type RequestEvent } from "@sveltejs/kit";
import { symmetricDecodeJWT, symmetricEncodeJWT } from "better-auth/crypto";
import { z } from "zod";
import { authRequest } from "./credentials.ts";
import { signedQuery, continueOAuth } from "./oauth-form.ts";
import { invitationPath, returnPath } from "./profiles.ts";
import { identity, services } from "./services.ts";

type Purpose = "verify" | "reset";
type Challenge = { email: string; registrationId?: string };
const verifyPath = "/overeni-emailu";
const resetPath = "/obnova-hesla";
const forgotPath = "/zapomenute-heslo";
const lifetime = 30 * 60;

function cookie(purpose: Purpose) {
  return "cinkbot-" + purpose;
}

// Keep the destination address out of URLs and bind the second step to the
// browser that started it. Passwords and codes never enter this cookie.
async function remember(event: RequestEvent, purpose: Purpose, data: Challenge) {
  const name = cookie(purpose);
  const { auth, origin } = services();
  const value = await symmetricEncodeJWT(data, (await auth.$context).secret, name, lifetime);
  event.cookies.set(name, value, {
    path: purpose === "verify" ? verifyPath : resetPath,
    httpOnly: true,
    secure: origin.startsWith("https:"),
    sameSite: "lax",
    maxAge: lifetime,
  });
}

async function current(event: RequestEvent, purpose: Purpose) {
  const name = cookie(purpose);
  const value = event.cookies.get(name);
  if (!value) return null;
  const { secret } = await services().auth.$context;
  return symmetricDecodeJWT<Challenge>(value, secret, name).catch(() => null);
}

export async function needsVerification(response: Response) {
  return (
    response.status === 403 &&
    (await response.json().catch(() => null))?.code === "EMAIL_NOT_VERIFIED"
  );
}

function destination(query: URLSearchParams) {
  const invite = invitationPath(query.get("invite"));
  const next = returnPath(query.get("next"));
  const suffix =
    invite !== "/"
      ? "?invite=" + invite.split("/")[2]
      : next
        ? "?next=" + encodeURIComponent(next)
        : "";
  return {
    suffix,
    login: invite !== "/" ? invite : "/" + suffix,
    target: invite !== "/" ? invite : (next ?? "/"),
  };
}

export async function beginVerification(
  event: RequestEvent,
  email: string,
  options: { registrationId?: string; next?: string | null; oauth?: URLSearchParams }
): Promise<never> {
  await remember(event, "verify", { email, registrationId: options.registrationId });
  if (options.oauth) redirect(303, verifyPath + "?connect=1&" + options.oauth.toString());
  const query = new URLSearchParams();
  if (event.params.invite) query.set("invite", event.params.invite);
  if (options.next) query.set("next", options.next);
  redirect(303, verifyPath + destination(query).suffix);
}

export const challengeLoad = (purpose: Purpose | "forgot") => async (event: RequestEvent) => {
  const { suffix, login } = destination(event.url.searchParams);
  const oauth =
    purpose === "verify" && event.url.searchParams.get("connect") === "1"
      ? await signedQuery(event)
      : null;
  const challenge = purpose === "forgot" ? null : await current(event, purpose);
  return {
    email: challenge?.email ?? null,
    login: oauth ? "/connect/login?" + oauth : login,
    forgot: forgotPath + suffix,
    query: oauth ? "&connect=1&" + oauth : suffix.replace(/^\?/, "&"),
  };
};

function problem(status: number, step: "send" | "confirm") {
  if (status === 429)
    return fail(429, { error: "Příliš mnoho pokusů. Počkejte minutu a zkuste to znovu." });
  if (status >= 500) return fail(503, { error: "Služba je dočasně nedostupná. Zkuste to znovu." });
  if (step === "send") return fail(400, { error: "O kód se nepodařilo požádat. Zkuste to znovu." });
  return fail(400, {
    field: "otp",
    error: "Kód není správný nebo už vypršel. Zkuste to znovu nebo si nechte poslat nový.",
  });
}

export async function forgotPassword(event: RequestEvent) {
  const form = await event.request.formData();
  const email = String(form.get("email") ?? "")
    .trim()
    .toLowerCase()
    .slice(0, 255);
  if (!z.email().max(254).safeParse(email).success)
    return fail(400, { email, field: "email", error: "Zadejte platný e-mail." });
  const result = await authRequest(event, "email-otp/request-password-reset", { email });
  if (!result.ok) return problem(result.status, "send");
  await remember(event, "reset", { email });
  redirect(303, resetPath + destination(event.url.searchParams).suffix);
}

// Better Auth returns a synthetic user on duplicate sign-up. That form cannot
// verify a previously created account or rotate its pending verification code.
async function matchesRegistration({ registrationId, email }: Challenge) {
  if (!registrationId) return true;
  const { internalAdapter } = await services().auth.$context;
  const account = await internalAdapter.findUserById(registrationId);
  return account?.email === email && !account.emailVerified;
}

// Sessions created before verification was required may still be active.
export async function verifyInvitationEmail(event: RequestEvent) {
  const current = await identity(event.request.headers);
  if (!current || current.emailVerified) redirect(303, invitationPath(event.params.invite));
  const { email } = current.user;
  const result = await authRequest(event, "send-verification-email", { email });
  if (!result.ok) {
    const failure = problem(result.status, "send");
    return fail(failure.status, { action: "verifyInvitationEmail", error: failure.data.error });
  }
  return beginVerification(event, email, {});
}

export const resend = (purpose: Purpose) => async (event: RequestEvent) => {
  const challenge = await current(event, purpose);
  if (!challenge) return fail(400, { error: "Platnost formuláře vypršela. Začněte znovu." });
  if (await matchesRegistration(challenge)) {
    const path =
      purpose === "verify" ? "send-verification-email" : "email-otp/request-password-reset";
    const response = await authRequest(event, path, { email: challenge.email });
    if (!response.ok) return problem(response.status, "send");
  }
  return {
    success: "Pokud je možné kód poslat, najdete ho za chvíli v e-mailu. Použijte nejnovější kód.",
  };
};

export const confirmCode = (purpose: Purpose) => async (event: RequestEvent) => {
  const challenge = await current(event, purpose);
  if (!challenge) return fail(400, { error: "Platnost formuláře vypršela. Začněte znovu." });
  const form = await event.request.formData();
  const otp = String(form.get("otp") ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(otp))
    return fail(400, { field: "otp", error: "Zadejte šest číslic z e-mailu." });
  const { email } = challenge;
  const dest = destination(event.url.searchParams);
  if (purpose === "reset") {
    const password = String(form.get("password") ?? "");
    if (password.length < 10 || password.length > 128)
      return fail(400, { field: "password", error: "Heslo musí mít 10 až 128 znaků." });
    const result = await authRequest(event, "email-otp/reset-password", { email, otp, password });
    if (!result.ok) return problem(result.status, "confirm");
    event.cookies.delete(cookie(purpose), { path: resetPath });
    redirect(303, dest.login + (dest.login.includes("?") ? "&" : "?") + "heslo=obnoveno");
  }
  if (!(await matchesRegistration(challenge))) return problem(400, "confirm");
  const oauth = event.url.searchParams.get("connect") === "1" ? await signedQuery(event) : null;
  const result = await authRequest(event, "email-otp/verify-email", {
    email,
    otp,
    ...(oauth ? { oauth_query: oauth.toString() } : {}),
  });
  if (!result.ok) return problem(result.status, "confirm");
  event.cookies.delete(cookie(purpose), { path: verifyPath });
  if (oauth) return continueOAuth(result);
  redirect(303, dest.target);
};
