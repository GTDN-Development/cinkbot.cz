import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { lookupSupplierInAres as lookup } from "../src/ares.ts";

const input = { organizationId: "test-business", ico: "00000001" };
const subject = { ico: input.ico, obchodniJmeno: "  Zkušební dílna  " };
const request = vi.fn<typeof fetch>();
const context = {
  actor: { userId: "owner", sessionId: "session" },
  business: { id: input.organizationId, name: "Test", role: "owner" as const },
  get tx(): never {
    throw new Error("The lookup must not persist any data.");
  },
};

beforeEach(() => {
  vi.stubGlobal("fetch", request.mockReset());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("requires owner permissions and exactly eight digits", () => {
  expect(lookup.permission).toBe("supplier:manage");
  expect(lookup.kind).toBe("read");
  expect(lookup.input.parse(input)).toEqual(input);
  for (const ico of ["1234567", "123456789", "1234567a", "../00000001", 12345678]) {
    expect(lookup.input.safeParse({ ...input, ico }).success).toBe(false);
  }
  expect(lookup.input.safeParse({ ...input, userId: "someone" }).success).toBe(false);
});

it("sends only the IČO and projects the public billing fields", async () => {
  request.mockResolvedValue(
    Response.json({
      ...subject,
      dic: "CZ00000001",
      sidlo: {
        nazevObce: "Brno",
        nazevUlice: "Ukázková",
        cisloDomovni: 105,
        cisloOrientacni: 3,
        cisloOrientacniPismeno: "a",
        psc: 60200,
      },
      dalsiUdaje: ["unrelated data"],
    })
  );
  const result = await lookup.run(context, input);
  expect(lookup.output.parse(result)).toEqual({
    status: "found",
    ico: input.ico,
    name: "Zkušební dílna",
    dic: "CZ00000001",
    street: "Ukázková 105/3a",
    postalCode: "60200",
    city: "Brno",
  });
  expect(request).toHaveBeenCalledExactlyOnceWith(
    "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/00000001",
    {
      headers: { accept: "application/json" },
      credentials: "omit",
      redirect: "error",
      signal: expect.any(AbortSignal),
    }
  );
});

it("handles an unnamed street and missing optional fields", async () => {
  request
    .mockResolvedValueOnce(
      Response.json({
        ...subject,
        sidlo: { nazevCastiObce: "Lhota", cisloDomovni: 23, pscTxt: "123 45" },
      })
    )
    .mockResolvedValueOnce(Response.json(subject));
  await expect(lookup.run(context, input)).resolves.toMatchObject({
    status: "found",
    street: "Lhota 23",
    postalCode: "12345",
    dic: "",
  });
  await expect(lookup.run(context, input)).resolves.toMatchObject({
    status: "found",
    street: "",
    city: "",
    postalCode: "",
    dic: "",
  });
});

it("keeps the business details when ARES reports a group VAT marker instead of a DIČ", async () => {
  request.mockResolvedValueOnce(Response.json({ ...subject, dic: "SKUPINOVE_DPH" }));
  await expect(lookup.run(context, input)).resolves.toMatchObject({
    status: "found",
    name: "Zkušební dílna",
    ico: input.ico,
    dic: "",
  });
});

it("separates missing records from failed requests and invalid responses", async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(lookup.run(context, input)).resolves.toEqual({ status: "not_found" });
  for (const response of [
    new Response("rate limit", { status: 429 }),
    new Response("server error", { status: 503 }),
    new Response("invalid JSON"),
    Response.json({ ...subject, ico: "00000002" }),
    Response.json({ ...subject, obchodniJmeno: " " }),
    Response.json({ ...subject, sidlo: { psc: "unknown" } }),
    Response.json({ ...subject, dic: "not a DIČ" }),
  ]) {
    request.mockResolvedValueOnce(response);
    await expect(lookup.run(context, input)).resolves.toEqual({ status: "unavailable" });
  }
  request.mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"));
  await expect(lookup.run(context, input)).resolves.toEqual({ status: "unavailable" });
});
