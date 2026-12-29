import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { member, operationEvent } from "@cinkbot/db";
import {
  patchBillingProfile,
  readBillingProfile,
  readSupplierSettings,
  updateBillingProfile,
  updateSupplierSettings,
} from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { execute } from "../src/operations.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const denied = { code: "access_denied" };
const invalid = { code: "invalid_input" };
const permissions = ["supplier:read", "supplier:write"];

it("restricts profile changes to the current owner, grant, profile and token scopes", async () => {
  const profile = await fixture();
  const { actor, organizationId, memberId, other } = profile;
  const agent = await delegateGrant(profile, permissions);
  const input = { organizationId, version: 0, changes: { name: "Nový profil" } };
  for (const scopes of [["invoice:write", "invoice:read"], ["supplier:read"], ["supplier:write"]]) {
    const limited = await delegateGrant(profile, scopes);
    await expect(execute(db, limited, patchBillingProfile, input)).rejects.toMatchObject(denied);
    await expect(
      execute(
        db,
        { ...limited, oauth: { ...limited.oauth, scopes: permissions } },
        patchBillingProfile,
        input
      )
    ).rejects.toMatchObject(denied);
    await expect(
      execute(db, { ...agent, oauth: { ...agent.oauth, scopes } }, patchBillingProfile, input)
    ).rejects.toMatchObject(denied);
  }
  await expect(execute(db, agent, readSupplierSettings, { organizationId })).rejects.toMatchObject(
    denied
  );
  await expect(
    execute(db, agent, updateSupplierSettings, defaultSupplierSettings(organizationId, "Pokus"))
  ).rejects.toMatchObject(denied);
  await expect(
    execute(db, agent, patchBillingProfile, { ...input, organizationId: other })
  ).rejects.toMatchObject(denied);
  for (const role of ["clerk", "accountant"] as const) {
    await db.update(member).set({ role }).where(eq(member.id, memberId));
    for (const who of [agent, { ...actor, surface: "webmcp" as const }]) {
      await expect(execute(db, who, readBillingProfile, { organizationId })).rejects.toMatchObject(
        denied
      );
      await expect(execute(db, who, patchBillingProfile, input)).rejects.toMatchObject(denied);
    }
  }
});

it("validates the merged identity before writing either record, and logs one successful concurrent editor", async () => {
  const profile = await fixture();
  const { organizationId } = profile;
  const agent = await delegateGrant(profile, permissions);
  const update = (changes: object, version = 0) =>
    execute(db, agent, patchBillingProfile, { organizationId, version, changes });
  for (const changes of [
    {},
    { name: "  " },
    { ico: "123" },
    { email: "foo" },
    { vatStatus: "payer" },
    { slug: "test" },
    { version: 1 },
    { bankAccount: "1111/0100" },
    { nextNumber: 55 },
    { logoChange: null },
    { appearance: {} },
    { emailTemplate: "text" },
    { additionalBankAccounts: [] },
  ]) {
    await expect(update(changes)).rejects.toMatchObject(invalid);
  }
  const both = await Promise.allSettled(
    ["První", "Druhý"].map((name) => update({ name, vatStatus: "identified", dic: "CZ12345678" }))
  );
  expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(both.find((r) => r.status === "rejected")?.reason).toMatchObject({ code: "conflict" });
  await expect(update({ name: "Nesmí se uložit", dic: "" }, 1)).rejects.toMatchObject({
    code: "invalid_input",
    issues: [{ field: "changes.dic" }],
  });
  const result = await execute(db, agent, readBillingProfile, { organizationId });
  expect(result).toEqual(both.find((r) => r.status === "fulfilled")?.value);
  expect(result).toMatchObject({ version: 1, vatStatus: "identified", dic: "CZ12345678" });
  expect(
    await db.select().from(operationEvent).where(eq(operationEvent.grantId, agent.oauth.grantId))
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ operation: "read_billing_profile" }),
      expect.objectContaining({
        operation: "update_billing_profile",
        organizationId,
        surface: "mcp",
      }),
    ])
  );
});

it("preserves private preferences, appearance and secondary accounts on partial and older edits", async () => {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const agent = await delegateGrant(profile, permissions);
  const secondary = "123457/0800";
  const saved = await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Firma"),
    bankAccount: "123457/0100",
    additionalBankAccounts: [secondary],
    bankAccountLabels: { [secondary]: "E-shop" },
    numberFormat: "custom",
    numberPrefix: "D",
    nextNumber: 44,
    defaultIntro: "Úvod",
    emailSubject: "Předmět",
    appearance: { template: "bold-v1", color: "navy", qrPayment: false },
  });
  const result = await execute(db, agent, patchBillingProfile, {
    organizationId,
    version: 1,
    changes: { phone: "+420 123 456 789" },
  });
  for (const key of [
    "bankAccount",
    "additionalBankAccounts",
    "bankAccountLabels",
    "appearance",
    "nextNumber",
    "emailSubject",
    "numberPrefix",
    "defaultIntro",
  ])
    expect(result).not.toHaveProperty(key);
  const after = await execute(db, actor, readSupplierSettings, { organizationId });
  expect(after).toEqual({ ...saved, phone: result.phone, version: 2 });
  const { additionalBankAccounts: _, bankAccountLabels: _labels, ...legacy } = after;
  await expect(
    execute(db, actor, updateSupplierSettings, { ...legacy, bankAccount: secondary })
  ).rejects.toMatchObject(invalid);
  const old = await execute(db, actor, updateSupplierSettings, { ...legacy, city: "Plzeň" });
  expect(old).toEqual({ ...after, city: "Plzeň", version: 3 });
  const identity = { expectedSlug: organizationId, slug: organizationId };
  const combined = await execute(db, actor, updateBillingProfile, {
    organizationId,
    settings: { ...legacy, version: old.version, city: "Praha" },
    profile: identity,
  });
  expect(combined).toEqual({ ...old, city: "Praha", version: 4 });
  const cleared = await execute(db, actor, updateBillingProfile, {
    organizationId,
    settings: { ...combined, additionalBankAccounts: [] },
    profile: identity,
  });
  expect(cleared.additionalBankAccounts).toEqual([]);
  expect(cleared.bankAccountLabels).toEqual({});
});
