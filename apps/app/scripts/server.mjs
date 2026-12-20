import { createServer } from "node:http";
import { getRequest, setResponse } from "@sveltejs/kit/node";
import { services } from "../src/lib/server/services.ts";

// Allow a 2 MiB logo with base64 and remote function framing.
process.env.BODY_SIZE_LIMIT ??= "3M";
const { handler } = await import("../build/handler.js");

const origin = new URL(process.env.BETTER_AUTH_URL).origin;
if (process.env.ORIGIN && new URL(process.env.ORIGIN).origin !== origin) {
  throw new Error("ORIGIN must match BETTER_AUTH_URL.");
}

// SvelteKit checks browser form origins before running server hooks. Native clients
// send URL-encoded OAuth requests without an Origin. Only these cookie-free requests
// go directly to the same Better Auth provider, with the original client credentials.
const nativeEndpoints = new Set([
  "/api/auth/oauth2/token",
  "/api/auth/oauth2/revoke",
  "/api/auth/oauth2/introspect",
]);

const server = createServer(async (req, res) => {
  const { headers, method, url } = req;
  if (
    method !== "POST" ||
    !nativeEndpoints.has(url) ||
    headers.origin !== undefined ||
    headers.cookie !== undefined ||
    headers["sec-fetch-site"] !== undefined ||
    headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded"
  ) {
    return handler(req, res, () => res.writeHead(404).end());
  }
  try {
    const request = await getRequest({ request: req, base: origin, bodySizeLimit: 65536 });
    request.headers.set("x-cinkbot-client-ip", req.socket.remoteAddress || "unknown");
    const result = await services().auth.handler(request);
    const response = new Response(result.body, { headers: result.headers, status: result.status });
    response.headers.set("cache-control", "no-store");
    response.headers.set("x-content-type-options", "nosniff");
    await setResponse(res, response);
  } catch {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }
});
server.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => server.closeAllConnections(), 30000).unref();
  });
}
