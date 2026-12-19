import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { error, redirect, type RequestEvent } from "@sveltejs/kit";
import { services } from "./services.ts";

export function invalidRequest(): never {
  error(400, "Odkaz pro připojení není platný nebo vypršel. Začněte znovu v připojované aplikaci.");
}

export async function signedQuery(event: RequestEvent) {
  const { auth, origin } = services();
  const input = event.url.searchParams;
  const keys = new Set(["sig", "ba_param", ...input.getAll("ba_param")]);
  const query = new URLSearchParams([...input].filter(([key]) => keys.has(key)));
  const signed = query.toString();
  if (
    signed.length > 32768 ||
    !(await verifyOAuthQueryParams(signed, (await auth.$context).secret))
  )
    invalidRequest();
  for (const key of [
    "client_id",
    "redirect_uri",
    "code_challenge",
    "code_challenge_method",
    "scope",
    "resource",
  ]) {
    if (query.getAll(key).length !== 1 || !query.get(key)) invalidRequest();
  }
  if (
    query.get("code_challenge_method") !== "S256" ||
    ![origin + "/mcp", origin + "/api/v1"].includes(query.get("resource")!)
  )
    invalidRequest();
  return query;
}

export async function continueOAuth(result: Response): Promise<never> {
  if (result.status === 429) error(429, "Příliš mnoho pokusů. Počkejte chvíli a zkuste to znovu.");
  if (!result.ok) invalidRequest();
  const next = await result.json();
  if (!next.redirect || typeof next.url !== "string" || !next.url) invalidRequest();
  redirect(303, next.url, { external: true });
}
