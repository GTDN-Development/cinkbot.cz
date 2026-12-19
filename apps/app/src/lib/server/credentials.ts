import type { RequestEvent } from "@sveltejs/kit";
import { parseSetCookieHeader, toCookieOptions } from "better-auth/cookies";
import { services } from "./services.ts";

// Keep the provider's raw organization routes private. Account and authorization
// forms share the same origin checks, rate limits and cookie handling.
export async function credentials(
  event: RequestEvent,
  path: "sign-in/email" | "sign-up/email" | "sign-out",
  body: Record<string, string>
) {
  return (await authRequest(event, path, body)).status;
}

export async function authRequest(
  event: RequestEvent,
  path: "sign-in/email" | "sign-up/email" | "sign-out" | "oauth2/consent",
  body: Record<string, string | boolean>
) {
  const { auth, origin } = services();
  const headers = new Headers(event.request.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  headers.set("accept", "application/json");
  headers.set("sec-fetch-mode", "cors");
  headers.set("x-cinkbot-client-ip", event.getClientAddress());
  const response = await auth.handler(
    new Request(new URL("/api/auth/" + path, origin), {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    })
  );
  for (const header of response.headers.getSetCookie()) {
    for (const [name, values] of parseSetCookieHeader(header)) {
      event.cookies.set(name, values.value, {
        ...toCookieOptions(values),
        path: values.path || "/",
      });
    }
  }
  return response;
}
