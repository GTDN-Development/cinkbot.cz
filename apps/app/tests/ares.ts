// Loaded by the Playwright server only. Keep the remote function, permission
// checks and ARES response parser in the test path without a live registry.
const realFetch = globalThis.fetch;
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== "ares.gov.cz") return realFetch(input, init);
  if (url.pathname !== "/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/00123456")
    return new Response(null, { status: 503 });
  return Response.json({
    ico: "00123456",
    obchodniJmeno: "Zkušební dílna",
    sidlo: { nazevObce: "Brno", nazevUlice: "Jarní", cisloDomovni: 12, psc: 60200 },
  });
};
