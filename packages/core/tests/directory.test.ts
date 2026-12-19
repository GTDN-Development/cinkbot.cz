import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import {
  createDatabase,
  member,
  organization,
  session,
  user,
  integrationGrant,
  oauthClient,
  oauthConsent,
  operationEvent,
} from "@cinkbot/db";
import { execute, listPermissions, type OAuthActor } from "../src/operations.ts";
import { listGrants, revokeGrant } from "../src/oauth.ts";
import {
  createCatalogItem,
  createCustomer,
  findCustomerByIco,
  getCatalogItem,
  getCustomer,
  listCatalogItems,
  listCustomers,
  lookupCustomerInAres,
  setCatalogItemArchived,
  setCustomerArchived,
  updateCatalogItem,
  updateCustomer,
} from "../src/directory-operations.ts";

if (process.env.CINKBOT_TEST_DB !== "1")
  throw new Error("Run pnpm test from the workspace root with Docker running.");
const db = createDatabase(process.env.DATABASE_URL!);
afterAll(() => db.$client.end());
afterEach(() => {
  vi.unstubAllGlobals();
});

// Give one user access to two profiles so a wrong ID cannot be hidden by a membership failure.
async function fixture(role = "owner") {
  const actor = { userId: randomUUID(), sessionId: randomUUID() };
  const organizationId = randomUUID();
  const other = randomUUID();
  const memberId = randomUUID();
  await db.insert(user).values({
    id: actor.userId,
    name: "Test",
    email: actor.userId + "@example.test",
  });
  await db.insert(session).values({
    id: actor.sessionId,
    userId: actor.userId,
    token: randomUUID(),
    expiresAt: new Date(Date.now() + 3600000),
  });
  await db
    .insert(organization)
    .values(
      [organizationId, other].map((id) => ({ id, slug: id, name: id, createdAt: new Date() }))
    );
  await db.insert(member).values([
    { id: memberId, organizationId, userId: actor.userId, role, createdAt: new Date() },
    {
      id: randomUUID(),
      organizationId: other,
      userId: actor.userId,
      role: "owner",
      createdAt: new Date(),
    },
  ]);
  return { actor, organizationId, other, memberId };
}

it("allows manual entry when ARES fails and applies membership changes immediately", async () => {
  const { actor, organizationId, memberId } = await fixture("clerk");
  const ico = "01234567";
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", request);
  await expect(execute(db, actor, lookupCustomerInAres, { organizationId, ico })).resolves.toEqual({
    status: "unavailable",
  });
  const customer = await execute(db, actor, createCustomer, {
    organizationId,
    ico,
    name: "  Dílna  ",
  });
  expect(customer).toMatchObject({ ico, name: "Dílna", email: "", version: 1, archived: false });
  expect(customer).not.toHaveProperty("searchText");
  expect(request).toHaveBeenCalledTimes(1);

  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  const key = { organizationId, id: customer.id };
  expect(await execute(db, actor, getCustomer, key)).toEqual(customer);
  await expect(
    execute(db, actor, setCustomerArchived, { ...key, version: 1, archived: true })
  ).rejects.toMatchObject({ code: "access_denied" });
  await expect(
    execute(db, actor, createCatalogItem, {
      organizationId,
      name: "Item",
      unit: "ks",
      priceHalere: 0,
    })
  ).rejects.toMatchObject({ code: "access_denied" });
  await db.delete(member).where(eq(member.id, memberId));
  await expect(execute(db, actor, listCustomers, { organizationId })).rejects.toMatchObject({
    code: "access_denied",
  });
});

it("reserves each nonempty IČO in one profile, including archived customers", async () => {
  const { actor, organizationId, other } = await fixture();
  const input = { organizationId, name: "Pekárna", ico: "01234567" };
  const create = () => execute(db, actor, createCustomer, input);
  const attempts = await Promise.allSettled([create(), create()]);
  expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
  expect(attempts.find((a) => a.status === "rejected")?.reason).toMatchObject({
    code: "duplicate",
  });
  const {
    items: [first],
  } = await execute(db, actor, listCustomers, { organizationId });
  const archived = await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: first.id,
    version: 1,
    archived: true,
  });
  await expect(create()).rejects.toMatchObject({ code: "duplicate" });
  const byIco = (business: string) =>
    execute(db, actor, findCustomerByIco, { organizationId: business, ico: input.ico });
  expect(await byIco(organizationId)).toEqual({
    match: { id: first.id, name: first.name, archived: true },
  });
  expect(await byIco(other)).toEqual({ match: null });
  await execute(db, actor, createCustomer, { ...input, organizationId: other });
  const second = await execute(db, actor, createCustomer, { organizationId, name: "Jan" });
  const { archived: _, ...edit } = second;
  await expect(
    execute(db, actor, updateCustomer, { ...edit, ico: input.ico })
  ).rejects.toMatchObject({ code: "duplicate" });
  expect(await execute(db, actor, listCustomers, { organizationId })).toEqual({
    items: [second],
    activeCount: 1,
    archivedCount: 1,
    total: 1,
  });
  const restored = await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: first.id,
    version: archived.version,
    archived: false,
  });
  expect(restored).toEqual({ ...first, version: 3 });
  expect(await byIco(organizationId)).toEqual({
    match: { id: first.id, name: first.name, archived: false },
  });
});

it("searches literal text, paginates equal names and updates the search index on edit", async () => {
  const { actor, organizationId } = await fixture();
  const first = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Čajovna U Řeky",
    ico: "00001234",
    email: "hello@example.test",
    note: "Private",
  });
  const list = (search: string, offset = 0) =>
    execute(db, actor, listCustomers, { organizationId, search, limit: 1, offset });
  await execute(db, actor, createCustomer, { organizationId, name: "Sleva 10%_a" });
  await execute(db, actor, createCustomer, { organizationId, name: "Sleva 10%_a" });
  for (const search of ["cajovna u reky", "ČAJOVNA", "00001", "HELLO@"]) {
    expect(await list(search)).toEqual({
      items: [first],
      activeCount: 3,
      archivedCount: 0,
      total: 1,
    });
  }
  expect((await list("Private")).total).toBe(0);
  const page = await list("%_");
  expect(page.total).toBe(2);
  expect(page.items[0].id).not.toBe((await list("%_", 1)).items[0].id);
  expect((await list("%_", 0)).items[0]).toEqual(page.items[0]);
  expect(await list("%_", 2)).toMatchObject({ items: [], total: 2 });
  const { archived, ...edit } = first;
  const renamed = await execute(db, actor, updateCustomer, { ...edit, name: "Nový název" });
  expect((await list("cajovna")).total).toBe(0);
  expect((await list("novy")).items).toEqual([renamed]);
  await expect(execute(db, actor, updateCustomer, edit)).rejects.toMatchObject({
    code: "conflict",
  });
  await expect(
    execute(db, actor, updateCustomer, {
      organizationId,
      id: first.id,
      version: 2,
      name: "Missing fields",
    })
  ).rejects.toMatchObject({ code: "invalid_input" });
});

it("never reads or overwrites customers and catalog entries through another profile", async () => {
  const { actor, organizationId, other } = await fixture();
  const customer = await execute(db, actor, createCustomer, { organizationId, name: "Klient" });
  const item = await execute(db, actor, createCatalogItem, {
    organizationId,
    name: "Školení",
    unit: "osoba",
    priceHalere: 70000,
  });
  const customerKey = { organizationId: other, id: customer.id };
  const itemKey = { organizationId: other, id: item.id };
  await expect(execute(db, actor, getCustomer, customerKey)).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(execute(db, actor, getCatalogItem, itemKey)).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(
    execute(db, actor, setCustomerArchived, { ...customerKey, version: 1, archived: true })
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    execute(db, actor, setCatalogItemArchived, { ...itemKey, version: 1, archived: true })
  ).rejects.toMatchObject({ code: "not_found" });
  expect((await execute(db, actor, listCustomers, { organizationId: other })).total).toBe(0);
  expect((await execute(db, actor, listCatalogItems, { organizationId: other })).total).toBe(0);
});

it("retains exact haléře, supports free items and rejects stale archive changes", async () => {
  const { actor, organizationId } = await fixture();
  const input = {
    organizationId,
    name: "Školení",
    unit: "osoba",
    description: "Životní prostředí",
    priceHalere: 99999999999999,
  };
  const first = await execute(db, actor, createCatalogItem, input);
  const key = { organizationId, id: first.id };
  expect(await execute(db, actor, getCatalogItem, key)).toMatchObject(input);
  const changed = await execute(db, actor, updateCatalogItem, {
    ...key,
    ...input,
    priceHalere: 0,
    version: 1,
  });
  const archive = (version: number, archived: boolean) =>
    execute(db, actor, setCatalogItemArchived, { ...key, version, archived });
  await expect(archive(1, true)).rejects.toMatchObject({ code: "conflict" });
  const archived = await archive(changed.version, true);
  expect(
    await execute(db, actor, listCatalogItems, {
      organizationId,
      search: "zivotni",
      archived: true,
    })
  ).toEqual({
    items: [archived],
    total: 1,
    archivedCount: 1,
    activeCount: 0,
  });
  expect(await archive(archived.version, false)).toEqual({ ...first, version: 4, priceHalere: 0 });
  for (const priceHalere of [-1, 0.1, "123", 100000000000000]) {
    expect(createCatalogItem.input.safeParse({ ...input, priceHalere }).success).toBe(false);
  }
  for (const query of [{ offset: -1 }, { limit: 101 }, { archived: "false" }, { search: "\0" }]) {
    expect(listCatalogItems.input.safeParse({ organizationId, ...query }).success).toBe(false);
  }
});

it("checks a grant against current roles and the original membership on every call", async () => {
  const { actor, organizationId, other, memberId } = await fixture("clerk");
  const userId = actor.userId;
  const grantId = randomUUID();
  const clientId = randomUUID();
  const scopes = ["directory:read", "directory:write"];
  const delegate: OAuthActor = {
    userId,
    surface: "mcp",
    oauth: {
      organizationId,
      grantId,
      clientId,
      scopes,
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    },
  };
  await db
    .insert(oauthClient)
    .values({ id: randomUUID(), clientId, redirectUris: ["https://example.test/"] });
  await db.insert(integrationGrant).values({ id: grantId, memberId });
  await db.insert(oauthConsent).values({
    id: randomUUID(),
    referenceId: grantId,
    clientId,
    userId,
    scopes,
    resources: ["https://example.test/mcp"],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const denied = { code: "access_denied" };
  expect(await listPermissions(db, delegate, organizationId)).toEqual(scopes);
  expect((await execute(db, actor, listGrants, { organizationId })).canWrite).toBe(true);
  await expect(
    execute(db, delegate, listCustomers, { organizationId: other })
  ).rejects.toMatchObject(denied);
  await expect(execute(db, delegate, listGrants, { organizationId })).rejects.toMatchObject(denied);
  await expect(
    execute(db, actor, revokeGrant, { organizationId: other, grantId })
  ).rejects.toMatchObject({ code: "not_found" });
  const created = await execute(db, delegate, createCustomer, { organizationId, name: "Example" });
  const events = await db.select().from(operationEvent).where(eq(operationEvent.grantId, grantId));
  expect(events).toMatchObject([
    {
      organizationId,
      userId,
      clientId,
      surface: "mcp",
      recordId: created.id,
      operation: "create_customer",
    },
  ]);

  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  expect(await listPermissions(db, delegate, organizationId)).toEqual(["directory:read"]);
  expect(await execute(db, actor, listGrants, { organizationId })).toMatchObject({
    canWrite: false,
    grants: [{ id: grantId, scopes }],
  });
  await expect(
    execute(db, delegate, createCustomer, { organizationId, name: "Denied" })
  ).rejects.toMatchObject(denied);
  await db.delete(member).where(eq(member.id, memberId));
  await db
    .insert(member)
    .values({ id: randomUUID(), organizationId, userId, role: "clerk", createdAt: new Date() });
  expect((await execute(db, actor, listGrants, { organizationId })).grants).toEqual([]);
  await expect(listPermissions(db, delegate, organizationId)).rejects.toMatchObject(denied);
  await expect(execute(db, delegate, listCustomers, { organizationId })).rejects.toMatchObject(
    denied
  );
});
