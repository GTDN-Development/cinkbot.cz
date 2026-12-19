import type { Handle } from "@sveltejs/kit/hooks";
import { oauthEndpoint } from "./lib/server/oauth.ts";

export const handle: Handle = async ({ event, resolve }) => {
  const response = (await oauthEndpoint(event)) ?? (await resolve(event));
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("referrer-policy", "strict-origin");
  response.headers.set("x-frame-options", "DENY");
  response.headers.set("x-content-type-options", "nosniff");
  return response;
};
