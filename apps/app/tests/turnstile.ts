// Preloaded only by the isolated registration server. Never contact Cloudflare.
const realFetch = globalThis.fetch;
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "127.0.0.1") return realFetch(input, init);
  if (url.href !== "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
    throw new Error("Unexpected external request in registration test");
  }
  const request = new Request(input, init);
  const body = await request.formData();
  const response = body.get("response");
  if (
    request.method !== "POST" ||
    request.redirect !== "error" ||
    [...body].length !== 2 ||
    body.get("secret") !== "test-local-secret" ||
    response === "unavailable"
  ) {
    return new Response(null, { status: 503 });
  }
  if (response === "expired") {
    return Response.json({ success: false, "error-codes": ["timeout-or-duplicate"] });
  }
  if (response !== "accepted" && response !== "other-host" && response !== "other-action") {
    return Response.json({ success: false, "error-codes": ["invalid-input-response"] });
  }
  return Response.json({
    success: true,
    action: response === "other-action" ? "login" : "register",
    hostname: response === "other-host" ? "other.example.test" : "127.0.0.1",
  });
};
