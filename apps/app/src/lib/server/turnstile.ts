import { error } from "@sveltejs/kit";
import { services } from "./services.ts";

export function registrationSiteKey() {
  const siteKey = process.env.PUBLIC_TURNSTILE_SITE_KEY?.trim();
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!siteKey && !secret) return undefined;
  // Never downgrade a partially configured installation to unprotected signup.
  const testKey = /^[123]x0{20,}[A-Z]{2}$/;
  if (!siteKey || !secret || testKey.test(siteKey) || testKey.test(secret) || siteKey === secret) {
    error(503, "Registrace je dočasně nedostupná. Zkuste to prosím později.");
  }
  return siteKey;
}

export function verifyRegistration(form: FormData) {
  if (!registrationSiteKey()) return "disabled";
  return verifyTurnstile(form, {
    secret: process.env.TURNSTILE_SECRET_KEY?.trim(),
    hostname: new URL(services().origin).hostname,
    action: "register",
  });
}

// Adapted from the GTDN UI Turnstile guide.
type TurnstileConfig = {
  secret: string | undefined;
  hostname: string;
  action: string;
};

async function verifyTurnstile(
  form: FormData,
  { secret, hostname, action }: TurnstileConfig
): Promise<"verified" | "rejected" | "unavailable"> {
  if (!secret || !hostname || !action) return "unavailable";

  const tokens = form.getAll("cf-turnstile-response");
  const token = tokens[0];
  if (tokens.length !== 1 || typeof token !== "string" || !token.trim() || token.length > 2048)
    return "rejected";

  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      redirect: "error",
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return "unavailable";

    const result = await response.json();
    if (result?.success === true) {
      return result.hostname === hostname && result.action === action ? "verified" : "rejected";
    }

    const codes = result?.["error-codes"];
    if (result?.success !== false || !Array.isArray(codes)) return "unavailable";
    return codes.includes("invalid-input-response") || codes.includes("timeout-or-duplicate")
      ? "rejected"
      : "unavailable";
  } catch {
    return "unavailable";
  }
}
