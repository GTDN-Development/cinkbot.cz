import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";
import { integrationGrant, member, organization, supplierSettings } from "@cinkbot/db";
import { readAccountingSettings, updateAccountingSettings } from "../src/accounting-operations.ts";
import { createCustomer } from "../src/directory-operations.ts";
import { importInvoice, prepareInvoice, readInvoice } from "../src/invoice-operations.ts";
import { copyCustomer } from "../src/invoice.ts";
import { logoDigest, putLogo } from "../src/logo-storage.ts";
import { execute } from "../src/operations.ts";
import {
  patchInvoiceSettings,
  previewInvoiceSettings,
  readInvoiceSettings,
} from "../src/settings-operations.ts";
import { readSupplierSettings, updateSupplierSettings } from "../src/supplier-operations.ts";
import { currentYear, defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

vi.mock("../src/logo-storage.ts", async (importOriginal) => {
  const storage = await importOriginal<typeof import("../src/logo-storage.ts")>();
  return {
    ...storage,
    putLogo: vi.fn(async (_id: string, png: Buffer) => storage.logoDigest(png)),
  };
});
afterEach(() => vi.clearAllMocks());

const scopes = ["settings:read", "settings:write"];
const denied = { code: "access_denied" };
const conflict = { code: "conflict" };
const invalid = { code: "invalid_input" };
const revision = () => ({ seriesYear: currentYear(), version: 0, accountingVersion: 0 });
const svg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="18"><rect width="12" height="12"/></svg>'
).toString("base64");

it("requires owner access, a bound profile and separate settings read and write scopes", async () => {
  const profile = await fixture();
  const { actor, memberId, organizationId, other } = profile;
  const input = { organizationId, ...revision(), changes: { defaults: { dueDays: 9 } } };
  const writer = await delegateGrant(profile, scopes);
  const reader = await delegateGrant(profile, ["settings:read"]);
  const initial = await execute(db, reader, readInvoiceSettings, { organizationId });
  const result = await execute(db, reader, previewInvoiceSettings, input);
  expect(result.before).toEqual(initial);
  expect(result.after.defaults.dueDays).toBe(9);
  expect(result.changedFields).toEqual(["defaults.dueDays"]);
  expect(await execute(db, reader, readInvoiceSettings, { organizationId })).toEqual(initial);
  await expect(execute(db, writer, readSupplierSettings, { organizationId })).rejects.toMatchObject(
    denied
  );
  await expect(
    execute(db, writer, patchInvoiceSettings, { ...input, organizationId: other })
  ).rejects.toMatchObject(denied);
  await expect(execute(db, reader, patchInvoiceSettings, input)).rejects.toMatchObject(denied);
  for (const grants of [["settings:write"], ["supplier:read", "supplier:write"]]) {
    const otherScope = await delegateGrant(profile, grants);
    await expect(
      execute(db, otherScope, readInvoiceSettings, { organizationId })
    ).rejects.toMatchObject(denied);
    await expect(execute(db, otherScope, patchInvoiceSettings, input)).rejects.toMatchObject(
      denied
    );
  }
  for (const role of ["clerk", "accountant"] as const) {
    await db.update(member).set({ role }).where(eq(member.id, memberId));
    for (const caller of [writer, { ...actor, surface: "webmcp" as const }]) {
      await expect(
        execute(db, caller, readInvoiceSettings, { organizationId })
      ).rejects.toMatchObject(denied);
      await expect(execute(db, caller, previewInvoiceSettings, input)).rejects.toMatchObject(
        denied
      );
      await expect(execute(db, caller, patchInvoiceSettings, input)).rejects.toMatchObject(denied);
    }
  }
});

it("projects and patches only requested preferences, even on legacy profiles", async () => {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const writer = await delegateGrant(profile, scopes);
  const privateFields = {
    bankAccount: "123457/0100",
    additionalBankAccounts: ["123457/0800"],
    street: "U Lesa 10",
    ico: "01234567",
    email: "private@example.test",
    dic: "CZ01234567",
    vatStatus: "payer",
  };
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Firma"),
    ...privateFields,
    nextNumber: 77,
    defaultUnit: "hod",
    emailSubject: "Děkujeme",
    appearance: { template: "bold-v1", color: "navy", qrPayment: false },
  });
  const name = " Firma ";
  await db.update(organization).set({ name }).where(eq(organization.id, organizationId));
  const legacy = {
    bankAccountLabels: { "123457/0800": "Tým", "111111/0100": "Legacy" },
    seriesYear: currentYear() - 1,
    appearance: { template: "bold-v1", color: "navy", qrPayment: false, logoId: "a".repeat(64) },
  };
  await db
    .update(supplierSettings)
    .set(legacy)
    .where(eq(supplierSettings.organizationId, organizationId));
  const saved = () =>
    db.select().from(supplierSettings).where(eq(supplierSettings.organizationId, organizationId));
  const [before] = await saved();
  const request = { organizationId, ...revision(), version: 1 };
  const changes = {
    defaults: { dueDays: 30, defaultIntro: "Dobrý den" },
    appearance: { qrPayment: true },
    accounting: { method: "flat-tax", band: 2, format: "csv" },
  };
  const preview = await execute(db, writer, previewInvoiceSettings, { ...request, changes });
  expect(preview.before.numbering.nextNumber).toBe(1);
  expect(preview.after.appearance).toEqual({
    template: "bold-v1",
    color: "navy",
    qrPayment: true,
    hasLogo: true,
    hasStamp: false,
  });
  for (const key of [
    ...Object.keys(privateFields),
    "name",
    "bankAccountLabels",
    "logoId",
    "a".repeat(64),
  ])
    expect(JSON.stringify(preview)).not.toContain(JSON.stringify(key));
  const result = await execute(db, { ...writer, surface: "rest" }, patchInvoiceSettings, {
    ...request,
    changes,
  });
  expect(result).toEqual({ ...preview.after, version: 2, accountingVersion: 1 });
  expect(result).toEqual(await execute(db, writer, readInvoiceSettings, { organizationId }));
  expect(await saved()).toEqual([
    {
      ...before,
      ...changes.defaults,
      appearance: { ...legacy.appearance, qrPayment: true },
      version: 2,
    },
  ]);
  expect(
    await db
      .select({ name: organization.name })
      .from(organization)
      .where(eq(organization.id, organizationId))
  ).toEqual([{ name }]);
  const again = { ...request, version: 2, accountingVersion: 1 };
  expect(await execute(db, writer, patchInvoiceSettings, { ...again, changes })).toEqual(result);
  expect(
    await execute(db, writer, patchInvoiceSettings, {
      ...again,
      changes: { accounting: { method: "books" } },
    })
  ).toMatchObject({
    version: 2,
    accountingVersion: 2,
    accounting: { method: "books", band: null, format: "csv" },
  });
  const next = await execute(db, writer, patchInvoiceSettings, {
    ...again,
    accountingVersion: 2,
    changes: { numbering: { nextNumber: 11 } },
  });
  expect(next.nextInvoiceNumber).toBe(currentYear() + "-011");
  expect(await saved()).toMatchObject([
    { seriesYear: currentYear(), nextNumber: 11, pastSeriesStarts: { [currentYear() - 1]: 77 } },
  ]);
});

it("validates the combined settings, both versions and the Prague year before any write", async () => {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const writer = await delegateGrant(profile, scopes);
  const input = { organizationId, ...revision() };
  for (const changes of [
    {},
    { defaults: {} },
    { name: "Nový" },
    { vatStatus: "payer" },
    { bankAccount: "123457/0800" },
    { defaults: { email: "x@example.test" } },
    { defaults: { dueDays: 366 } },
    { defaults: { emailSubject: "line\nline" } },
    { numbering: { nextNumber: 0 } },
    { numbering: { numberFormat: "custom" } },
    { numbering: { numberPrefix: "X\uffff" } },
    { accounting: { method: "records", band: 1 } },
    { accounting: { version: 42 } },
    { appearance: { logoId: "b".repeat(64) } },
    { appearance: { hasStamp: true } },
    { appearance: { stampId: null } },
    { stampChange: "https://example.test/image" },
  ]) {
    await expect(
      execute(db, writer, previewInvoiceSettings, { ...input, changes })
    ).rejects.toMatchObject(invalid);
    await expect(
      execute(db, writer, patchInvoiceSettings, { ...input, changes })
    ).rejects.toMatchObject(invalid);
  }
  const changes = {
    numbering: { nextNumber: 18 },
    accounting: { format: "excel" },
    logoChange: svg,
  };
  for (const stale of [
    { version: 1 },
    { accountingVersion: 1 },
    { seriesYear: currentYear() - 1 },
  ]) {
    await expect(
      execute(db, writer, patchInvoiceSettings, { ...input, ...stale, changes })
    ).rejects.toMatchObject(conflict);
  }
  expect(putLogo).not.toHaveBeenCalled();
  expect(await execute(db, actor, readAccountingSettings, { organizationId })).toMatchObject({
    version: 0,
  });
  expect(await execute(db, actor, readSupplierSettings, { organizationId })).toMatchObject({
    version: 0,
  });
});

it("previews reservations in another series without mutating issued documents", async () => {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const writer = await delegateGrant(profile, scopes);
  const year = currentYear();
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Firma"),
    ico: "01234567",
    street: "U Lesa 8",
    city: "Písek",
    postalCode: "397 01",
    nextNumber: 7,
  });
  const customer = await execute(db, actor, createCustomer, { organizationId, name: "Pekárna" });
  const draft = await execute(db, actor, prepareInvoice, { organizationId });
  const document = await execute(db, actor, importInvoice, {
    organizationId,
    id: randomUUID(),
    version: 0,
    requestId: randomUUID(),
    source: "archiv",
    externalId: randomUUID(),
    number: "FA" + year + "/0045",
    invoice: {
      ...draft,
      paymentMethod: "cash",
      customer: copyCustomer(organizationId, customer),
      items: [
        {
          id: randomUUID(),
          sourceId: null,
          sourceVersion: null,
          quantity: "1",
          vatRate: 0,
          name: "Školení",
          description: "",
          unit: "ks",
          priceHalere: 100,
        },
      ],
    },
  });
  const input = { organizationId, ...revision(), version: 1 };
  const changes = {
    numbering: {
      numberFormat: "custom",
      numberPrefix: "FA",
      numberDigits: 4,
      numberSeparator: "/",
    },
    appearance: { qrPayment: false },
  };
  const preview = await execute(db, writer, previewInvoiceSettings, { ...input, changes });
  expect(preview.before.nextInvoiceNumber).toBe(year + "-007");
  expect(preview.after).toMatchObject({
    nextInvoiceNumber: "FA" + year + "/0046",
    nextVariableSymbol: year + "0046",
  });
  const result = await execute(db, writer, patchInvoiceSettings, { ...input, changes });
  expect(result).toEqual({ ...preview.after, version: 2 });
  expect(result).toEqual(await execute(db, writer, readInvoiceSettings, { organizationId }));
  await expect(
    execute(db, writer, patchInvoiceSettings, {
      ...input,
      version: 2,
      changes: { numbering: { nextNumber: 45 } },
    })
  ).rejects.toMatchObject(conflict);
  expect(
    (await execute(db, actor, readInvoice, { organizationId, id: document.id })).invoice
  ).toEqual(document);
});

it("validates both images before storing normalized PNGs and never accepts storage references", async () => {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const writer = await delegateGrant(profile, scopes);
  const input = { organizationId, ...revision() };
  const changes = { logoChange: svg, stampChange: svg };
  const preview = await execute(db, writer, previewInvoiceSettings, { ...input, changes });
  expect(preview.after.appearance).toMatchObject({ hasLogo: true, hasStamp: true });
  expect(preview.changedFields).toEqual(["logoChange", "stampChange"]);
  expect(JSON.stringify(preview)).not.toContain(svg);
  await expect(
    execute(db, writer, patchInvoiceSettings, {
      ...input,
      changes: { ...changes, stampChange: "AAAA" },
    })
  ).rejects.toMatchObject({
    ...invalid,
    issues: [{ field: "changes.stampChange", code: "invalid_logo" }],
  });
  expect(putLogo).not.toHaveBeenCalled();
  const result = await execute(db, writer, patchInvoiceSettings, { ...input, changes });
  expect(result).toEqual({ ...preview.after, version: 1 });
  expect(putLogo).toHaveBeenCalledTimes(2);
  const [id, png] = vi.mocked(putLogo).mock.calls[0];
  expect(id).toBe(organizationId);
  const key = logoDigest(png);
  expect(JSON.stringify(result)).not.toContain(key);
  const remove = { ...input, version: 1, changes: { logoChange: null } };
  const cleared = await execute(db, writer, patchInvoiceSettings, remove);
  expect(cleared.appearance).toMatchObject({ hasLogo: false, hasStamp: true });
  const saved = await execute(db, actor, readSupplierSettings, { organizationId });
  expect(saved.appearance.logoId).toBeUndefined();
  expect(saved.appearance.stampId).toBe(key);
});

it("releases the profile during uploads, rechecks both versions and leaves no partial change", async () => {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const writer = await delegateGrant(profile, scopes);
  const input = {
    organizationId,
    ...revision(),
    changes: { logoChange: svg, defaults: { defaultUnit: "den" }, accounting: { format: "pdf" } },
  };
  vi.mocked(putLogo).mockImplementationOnce(async (_id, png) => {
    await execute(db, actor, updateAccountingSettings, {
      organizationId,
      version: 0,
      method: "records",
      band: null,
      format: "csv",
    });
    return logoDigest(png);
  });
  await expect(execute(db, writer, patchInvoiceSettings, input)).rejects.toMatchObject(conflict);
  expect(await execute(db, writer, readInvoiceSettings, { organizationId })).toMatchObject({
    version: 0,
    accountingVersion: 1,
    appearance: { hasLogo: false },
    defaults: { defaultUnit: "ks" },
    accounting: { format: "csv" },
  });
});

it("rechecks the grant after an upload and before attaching an image", async () => {
  const profile = await fixture();
  const { organizationId } = profile;
  const writer = await delegateGrant(profile, scopes);
  vi.mocked(putLogo).mockImplementationOnce(async (_id, png) => {
    await db
      .update(integrationGrant)
      .set({ enabledScopes: ["settings:read"] })
      .where(eq(integrationGrant.id, writer.oauth.grantId));
    return logoDigest(png);
  });
  const request = { organizationId, ...revision(), changes: { stampChange: svg } };
  await expect(execute(db, writer, patchInvoiceSettings, request)).rejects.toMatchObject(denied);
  expect(await execute(db, writer, readInvoiceSettings, { organizationId })).toMatchObject({
    version: 0,
    appearance: { hasStamp: false },
  });
});
