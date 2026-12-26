import type { Handle } from "@sveltejs/kit/hooks";
import { handleRead } from "./lib/server/read-request.ts";
import { oauthEndpoint } from "./lib/server/oauth.ts";

export const handle: Handle = async ({ event, resolve }) => {
  const response =
    (await oauthEndpoint(event)) ??
    (event.request.method === "GET"
      ? await handleRead(event.request, () => resolve(event))
      : await resolve(event));
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("referrer-policy", "strict-origin");
  response.headers.set("x-frame-options", "DENY");
  response.headers.set("x-content-type-options", "nosniff");
  return response;
};
