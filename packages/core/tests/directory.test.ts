import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";
import { directoryReceipt, member, oauthClient, operationEvent } from "@cinkbot/db";
import { fixture, db, delegateGrant } from "./profile-fixture.ts";
import { execute, listPermissions } from "../src/operations.ts";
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

afterEach(() => {
  vi.unstubAllGlobals();
});

it("replays one contact creation per profile without exposing edits to a write-only grant", async () => {
  const profile = await fixture();
  const { actor, organizationId, other } = profile;
  const agent = await delegateGrant(profile, ["directory:write"]);
  const requestId = randomUUID();
  const input = { organizationId, requestId, name: "Dílna" };
  const conflict = { code: "conflict" };
  const [first, retry] = await Promise.all([
    execute(db, agent, createCustomer, input),
    execute(db, agent, createCustomer, {
      ...input,
      requestId: requestId.toUpperCase(),
      name: " Dílna ",
      email: "",
    }),
  ]);
  expect(retry).toEqual(first);
  expect(first).not.toHaveProperty("requestId");
  expect((await execute(db, actor, listCustomers, { organizationId })).total).toBe(1);
  const otherGrant = await delegateGrant(profile, ["directory:write"]);
  await expect(execute(db, otherGrant, createCustomer, input)).rejects.toMatchObject(conflict);
  await expect(
    execute(db, agent, createCustomer, { ...input, note: "Different" })
  ).rejects.toMatchObject(conflict);
  await expect(
    execute(db, agent, createCatalogItem, { ...input, unit: "ks", priceHalere: 0 })
  ).rejects.toMatchObject(conflict);
  const separate = await execute(db, actor, createCustomer, { ...input, organizationId: other });
  expect(separate.id).not.toBe(first.id);
  const { archived: _, ...edit } = first;
  await execute(db, actor, updateCustomer, { ...edit, note: "Private update" });
  await expect(execute(db, agent, createCustomer, input)).rejects.toMatchObject(conflict);
  await execute(db, actor, revokeGrant, { organizationId, grantId: agent.oauth.grantId });
  await expect(execute(db, agent, createCustomer, input)).rejects.toMatchObject({
    code: "access_denied",
  });
});

it("commits catalog entries and receipts together and preserves intentional duplicates", async () => {
  const { actor, organizationId } = await fixture();
  const requestId = randomUUID();
  const input = { organizationId, requestId, name: "Konzultace", unit: "hod", priceHalere: 10000 };
  const interrupted = new Error("interrupted before commit");
  await expect(
    db.transaction(async (tx) => {
      await execute(tx, actor, createCatalogItem, input);
      throw interrupted;
    })
  ).rejects.toBe(interrupted);
  expect(
    await db.select().from(directoryReceipt).where(eq(directoryReceipt.requestId, requestId))
  ).toEqual([]);
  const saved = await execute(db, actor, createCatalogItem, input);
  expect(await execute(db, actor, createCatalogItem, input)).toEqual(saved);
  await expect(
    execute(db, actor, createCatalogItem, { ...input, priceHalere: 0 })
  ).rejects.toMatchObject({ code: "conflict" });
  const another = await execute(db, actor, createCatalogItem, {
    ...input,
    requestId: randomUUID(),
  });
  expect(another.id).not.toBe(saved.id);
  expect((await execute(db, actor, listCatalogItems, { organizationId })).total).toBe(2);
});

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

it("orders active and archived contacts by Czech name before pagination", async () => {
  const { actor, organizationId } = await fixture();
  for (const name of ["Iglú", "Chalupa", "Hora", "Čajovna", "cukr"]) {
    const { id, version } = await execute(db, actor, createCustomer, { organizationId, name });
    if (name === "Chalupa" || name === "Hora") {
      await execute(db, actor, setCustomerArchived, {
        organizationId,
        id,
        version,
        archived: true,
      });
    }
  }
  const names = async (archived: boolean, offset = 0) => {
    const page = await execute(db, actor, listCustomers, {
      organizationId,
      archived,
      offset,
      limit: 2,
    });
    return page.items.map((row) => row.name);
  };
  expect(await names(false)).toEqual(["cukr", "Čajovna"]);
  expect(await names(false, 2)).toEqual(["Iglú"]);
  expect(await names(true)).toEqual(["Hora", "Chalupa"]);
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
  for (const search of ["cajovna u reky", "ČAJOVNA", "00001", "000 01 234", "HELLO@"]) {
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

it("accepts the group VAT placeholder without storing it or overwriting a known DIČ", async () => {
  const { actor, organizationId } = await fixture();
  const marker = "SKUPINOVE_DPH";
  const created = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Skupina",
    dic: marker,
  });
  expect(created.dic).toBe("");
  const { archived, ...edit } = created;
  const update = (version: number, dic: string) =>
    execute(db, actor, updateCustomer, { ...edit, version, dic, name: "Skupina " + version });
  const known = await update(created.version, "cz12345678");
  expect(known.dic).toBe("CZ12345678");
  const retained = await update(known.version, marker);
  expect(retained).toMatchObject({ name: "Skupina 2", dic: known.dic });
  const cleared = await update(retained.version, "");
  expect(cleared.dic).toBe("");
  await expect(update(cleared.version, "SKUPINOVE_DPH_2")).rejects.toMatchObject({
    code: "invalid_input",
  });
  await expect(
    execute(db, actor, createCustomer, { organizationId, name: "Invalid", dic: "CZ12" })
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
  const profile = await fixture("clerk");
  const { actor, organizationId, other, memberId } = profile;
  const scopes = ["directory:read", "directory:write"];
  const delegate = await delegateGrant(profile, scopes);
  const {
    userId,
    oauth: { grantId, clientId },
  } = delegate;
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
    grants: [{ id: grantId, disabled: false, scopes, activeScopes: ["directory:read"] }],
  });
  await expect(
    execute(db, delegate, createCustomer, { organizationId, name: "Denied" })
  ).rejects.toMatchObject(denied);
  await db.update(oauthClient).set({ disabled: true }).where(eq(oauthClient.clientId, clientId));
  await expect(listPermissions(db, delegate, organizationId)).rejects.toMatchObject(denied);
  expect((await execute(db, actor, listGrants, { organizationId })).grants).toMatchObject([
    { id: grantId, scopes, disabled: true, activeScopes: [] },
  ]);
  await db.update(oauthClient).set({ disabled: false }).where(eq(oauthClient.clientId, clientId));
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

it("reports only phase timings and fixed labels for slow audited transactions", async () => {
  const { actor, organizationId } = await fixture();
  const input = { organizationId, name: "Private customer" };
  let elapsed = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => elapsed);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const slow = {
      ...createCustomer,
      run: async (...args: Parameters<typeof createCustomer.run>) => {
        elapsed += 501;
        return createCustomer.run(...args);
      },
    };
    await db.transaction((tx) => execute(tx, actor, slow, input));
    await execute(db, actor, createCustomer, input);
    expect(warn).not.toHaveBeenCalled();
    await execute(db, actor, slow, input);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0][0])).toEqual({
      message: "Slow audited transaction",
      surface: "ui",
      operation: "create_customer",
      totalMs: 501,
      poolAndBeginMs: 0,
      authorizationMs: 0,
      operationMs: 501,
      auditMs: 0,
      commitAndReleaseMs: 0,
      commitLoopActiveMs: expect.any(Number),
    });
  } finally {
    warn.mockRestore();
    clock.mockRestore();
  }
});
