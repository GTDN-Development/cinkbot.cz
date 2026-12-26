import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { integrationGrant, operationEvent, organization, session } from "@cinkbot/db";
import { lookupSupplierInAres } from "../src/ares.ts";
import { lookupCustomerInAres } from "../src/directory-operations.ts";
import { execute } from "../src/operations.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const ico = "00000001";
const subject = { ico, obchodniJmeno: "Zkušební dílna" };
const request = vi.fn<typeof fetch>();
const denied = { code: "access_denied" };

beforeEach(() => {
  vi.stubGlobal("fetch", request.mockReset());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([lookupSupplierInAres, lookupCustomerInAres])(
  "$name checks the input and permission before contacting ARES and audits an authorized read once",
  async (lookup) => {
    const profile = await fixture();
    const input = { organizationId: profile.organizationId, ico };
    const wrong = await delegateGrant(profile, ["invoice:read"]);
    const reader = await delegateGrant(profile, [lookup.permission]);
    await expect(execute(db, reader, lookup, { ...input, ico: "12" })).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(execute(db, wrong, lookup, input)).rejects.toMatchObject(denied);
    await expect(db.transaction((tx) => execute(tx, reader, lookup, input))).rejects.toThrow(
      "outside a transaction"
    );
    expect(request).not.toHaveBeenCalled();

    request.mockResolvedValueOnce(Response.json(subject));
    await expect(execute(db, reader, lookup, input)).resolves.toMatchObject({
      status: "found",
      ico,
    });
    expect(request).toHaveBeenCalledTimes(1);
    const events = await db
      .select()
      .from(operationEvent)
      .where(eq(operationEvent.organizationId, input.organizationId));
    expect(events).toMatchObject([
      { operation: lookup.name, surface: "mcp", grantId: reader.oauth.grantId, recordId: null },
    ]);
  }
);

it.each([lookupSupplierInAres, lookupCustomerInAres])(
  "$name lets a profile write and a revocation finish during ARES and withholds the result",
  async (lookup) => {
    const profile = await fixture();
    const { organizationId } = profile;
    const reader = await delegateGrant(profile, [lookup.permission]);
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<Response>();
    request.mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    const result = execute(db, reader, lookup, { organizationId, ico });
    try {
      await Promise.race([started.promise, result]);
      await db.transaction(async (tx) => {
        // A regression must fail quickly instead of deadlocking the test.
        await tx.execute(sql`set local lock_timeout = '1s'`);
        await tx
          .update(organization)
          .set({ name: "Nový název" })
          .where(eq(organization.id, organizationId));
        await tx.delete(integrationGrant).where(eq(integrationGrant.id, reader.oauth.grantId));
      });
    } finally {
      pending.resolve(Response.json(subject));
    }
    await expect(result).rejects.toMatchObject(denied);
    expect(request).toHaveBeenCalledTimes(1);
    expect(
      await db
        .select()
        .from(operationEvent)
        .where(eq(operationEvent.organizationId, organizationId))
    ).toEqual([]);
  }
);

it("rechecks the WebMCP session even when the registry is unavailable", async () => {
  const { actor, organizationId } = await fixture();
  request.mockImplementationOnce(async () => {
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '1s'`);
      await tx.delete(session).where(eq(session.id, actor.sessionId));
    });
    return new Response(null, { status: 503 });
  });
  await expect(
    execute(db, { ...actor, surface: "webmcp" }, lookupSupplierInAres, {
      organizationId,
      ico,
    })
  ).rejects.toMatchObject(denied);
  expect(request).toHaveBeenCalledTimes(1);
});
