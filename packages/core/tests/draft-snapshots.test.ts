import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { customerFields } from "../src/directory.ts";
import {
  applyRefresh,
  copyCatalogItem,
  copyCustomer,
  copySupplier,
  draftSnapshot,
  previewRefresh,
} from "../src/draft-snapshots.ts";
import { calculateDraftTotals } from "../src/draft-totals.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";

const organizationId = "sole-trader";
const base = { organizationId, archived: false, version: 1 };
const client = {
  ...base,
  id: randomUUID(),
  ...customerFields.parse({ name: "Odběratel", city: "Písek", note: "Internal only" }),
};
const service = {
  ...base,
  id: randomUUID(),
  name: "Kurz",
  description: "",
  unit: "osoba",
  priceHalere: 70_000,
};

it("copies only billing details and keeps them when the source changes or is archived", () => {
  const settings = {
    ...defaultSupplierSettings(organizationId, "Dodavatel"),
    bankAccount: "123/0100",
    emailTemplate: "Private template",
  };
  const party = { ...client, phone: "+420 123 456 789" };
  const seller = copySupplier(organizationId, settings);
  const buyer = copyCustomer(organizationId, party);
  settings.name = "New name";
  settings.bankAccount = "";
  party.city = "Praha";
  party.archived = true;
  expect(seller.fields).toMatchObject({ name: "Dodavatel", bankAccount: "123/0100" });
  expect(seller.fields).not.toHaveProperty("emailTemplate");
  expect(seller.fields).not.toHaveProperty("nextNumber");
  expect(buyer.fields).toMatchObject({ city: "Písek", phone: party.phone });
  expect(buyer.fields).not.toHaveProperty("note");
  expect(draftSnapshot.parse(JSON.parse(JSON.stringify(buyer)))).toEqual(buyer);
  expect(() => copyCustomer(organizationId, party)).toThrow(RangeError);
});

it("keeps local changes until selected differences are explicitly applied", () => {
  const original = copyCustomer(organizationId, client);
  original.fields.name = "Local name";
  const updated = copyCustomer(organizationId, { ...client, city: "Praha", version: 2 });
  const preview = previewRefresh(original, updated);
  expect(preview.changes).toEqual([
    { field: "name", before: "Local name", after: client.name },
    { field: "city", before: "Písek", after: "Praha" },
  ]);
  expect(applyRefresh(original, updated, { ...preview, changes: [] })).toEqual(original);
  const selected = applyRefresh(original, updated, {
    ...preview,
    changes: preview.changes.slice(1),
  });
  expect(selected).toMatchObject({
    sourceVersion: 2,
    fields: { name: "Local name", city: "Praha" },
  });
  expect(original.fields.city).toBe("Písek");
  expect(previewRefresh(selected, updated).changes).toEqual([preview.changes[0]]);
});

it("refreshes a catalog description without repricing a draft for 18 people", () => {
  const original = copyCatalogItem(organizationId, service);
  const updated = copyCatalogItem(organizationId, {
    ...service,
    description: "New description",
    version: 2,
    priceHalere: 90_000,
  });
  const preview = previewRefresh(original, updated);
  const line = applyRefresh(original, updated, {
    ...preview,
    changes: preview.changes.filter((change) => change.field === "description"),
  });
  expect(line.fields.description).toBe("New description");
  expect(calculateDraftTotals([{ ...line.fields, quantity: "18", vatRate: 0 }]).grossHalere).toBe(
    1_260_000
  );
  expect(applyRefresh(original, updated, preview).fields.priceHalere).toBe(90_000);
  expect(() => copyCatalogItem(organizationId, { ...service, archived: true })).toThrow(RangeError);
});

it("rejects foreign profiles, replaced records, stale previews and injected fields", () => {
  const original = copyCustomer(organizationId, client);
  const latest = copyCustomer(organizationId, { ...client, city: "Plzeň", version: 2 });
  const preview = previewRefresh(original, latest);
  expect(() => copyCustomer("company", client)).toThrow(RangeError);
  expect(() => copySupplier("company", defaultSupplierSettings(organizationId, "Owner"))).toThrow(
    RangeError
  );
  expect(() => copyCatalogItem("company", service)).toThrow(RangeError);
  expect(() => previewRefresh(original, { ...latest, sourceId: randomUUID() })).toThrow(RangeError);
  expect(() => previewRefresh(latest, original)).toThrow(RangeError);
  expect(() => applyRefresh(original, { ...latest, sourceVersion: 3 }, preview)).toThrow(
    RangeError
  );
  expect(() => applyRefresh(original, latest, { ...preview, sourceId: randomUUID() })).toThrow(
    RangeError
  );
  for (const field of ["note", "__proto__", "city"]) {
    expect(() =>
      applyRefresh(original, latest, {
        ...preview,
        changes: [{ field, before: "Písek", after: "Fake" }],
      })
    ).toThrow(RangeError);
  }
  original.fields.city = "Local";
  expect(() => applyRefresh(original, latest, preview)).toThrow(RangeError);
});

it("revalidates selected supplier fields as a set", () => {
  const settings = defaultSupplierSettings(organizationId, "Owner");
  const original = copySupplier(organizationId, settings);
  const latest = copySupplier(organizationId, {
    ...settings,
    vatStatus: "payer",
    dic: "CZ12345678",
    version: 1,
  });
  const preview = previewRefresh(original, latest);
  expect(() =>
    applyRefresh(original, latest, {
      ...preview,
      changes: preview.changes.filter((change) => change.field === "vatStatus"),
    })
  ).toThrow();
  expect(applyRefresh(original, latest, preview)).toEqual(latest);
});
