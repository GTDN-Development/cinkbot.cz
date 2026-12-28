import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { operationEvent } from "@cinkbot/db";
import {
  previewCustomerCorrections,
  applyCustomerCorrections,
} from "../src/customer-corrections.ts";
import {
  createCustomer,
  setCustomerArchived,
  updateCustomer,
} from "../src/directory-operations.ts";
import {
  issueCreditNote,
  issueInvoice,
  prepareInvoice,
  readInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { setInvoiceLock } from "../src/invoice-review-operations.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

async function setup() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Firma"),
    ico: "01234567",
    street: "Ulice 12",
    city: "Písek",
    postalCode: "397 01",
    bankAccount: "1234570/0100",
  });
  const details = {
    organizationId,
    name: "Dílna",
    city: "Praha",
    street: "Původní 1",
    note: "Soukromá poznámka",
  };
  const customer = await execute(db, actor, createCustomer, details);
  const another = await execute(db, actor, createCustomer, details);
  const base = await execute(db, actor, prepareInvoice, { organizationId });
  const selection = {
    organizationId,
    customerId: customer.id,
    from: "2025-03-01",
    to: "2025-03-31",
    fields: ["city", "street"],
  };
  const write = (issueDate = selection.from, buyer = customer) => ({
    organizationId,
    id: randomUUID(),
    requestId: randomUUID(),
    version: 0,
    invoice: {
      ...base,
      issueDate,
      dueDate: "2025-04-15",
      customer: copyCustomer(organizationId, buyer),
      paymentMethod: "cash",
      items: [
        {
          id: randomUUID(),
          sourceId: null,
          sourceVersion: null,
          name: "Oprava",
          description: "",
          quantity: "1",
          unit: "ks",
          priceHalere: 1000,
          vatRate: 0,
        },
      ],
    },
  });
  const issue = (date?: string, buyer?: typeof customer) =>
    execute(db, actor, issueInvoice, write(date, buyer));
  const move = async (version = 1) => {
    const { archived: _, ...record } = customer;
    return execute(db, actor, updateCustomer, {
      ...record,
      version,
      name: "Nový název",
      city: "Brno",
      street: "",
    });
  };
  const preview = (overrides = {}) =>
    execute(db, actor, previewCustomerCorrections, { ...selection, ...overrides });
  const review = async () => {
    const result = await preview();
    const selected = result.items
      .filter((row) => !row.excluded)
      .map(({ id, version, lockVersion }) => ({ id, version, lockVersion }));
    return { ...selection, customerVersion: result.customerVersion, selected };
  };
  const read = async (id: string, version?: number) =>
    (await execute(db, actor, readInvoice, { organizationId, id, version })).invoice;
  const lock = (id: string, locked = true) =>
    execute(db, actor, setInvoiceLock, {
      id,
      organizationId,
      version: 1,
      locked,
      lockVersion: locked ? 0 : 1,
      requestId: randomUUID(),
    });
  return {
    ...profile,
    customer,
    another,
    selection,
    issue,
    write,
    move,
    preview,
    review,
    read,
    lock,
  };
}

it("keeps a customer's UUID linked for later corrections when an integration uses uppercase", async () => {
  const { actor, customer, write, move, review, read } = await setup();
  const command = write();
  command.invoice.customer.sourceId = customer.id.toUpperCase();
  const issued = await execute(db, actor, issueInvoice, command);
  await move();
  const approval = await review();
  expect(approval.selected).toEqual([{ id: issued.id, version: 1, lockVersion: 0 }]);
  await execute(db, actor, applyCustomerCorrections, approval);
  expect((await read(issued.id)).customer).toMatchObject({
    sourceId: customer.id,
    fields: { city: "Brno" },
  });
});

it("refreshes selected customer fields by exact contact and inclusive issue dates, preserving other fields and old versions", async () => {
  const { actor, another, selection, issue, write, move, preview, review, read } = await setup();
  const earlier = await issue("2025-02-28");
  const first = await issue();
  const second = await issue(selection.to);
  await issue("2025-04-01");
  await issue(selection.from, another);
  await execute(db, actor, saveInvoiceDraft, write());
  expect((await preview()).items.map((row) => row.excluded)).toEqual(["unchanged", "unchanged"]);
  await move();
  const changes = await preview();
  expect(changes.total).toBe(2);
  expect(changes.items.map((row) => row.id)).toEqual([first.id, second.id]);
  expect(changes.items[0].changes).toEqual([
    { field: "city", before: "Praha", after: "Brno" },
    { field: "street", before: "Původní 1", after: "" },
  ]);
  expect(JSON.stringify(changes)).not.toContain("Soukromá");
  expect((await preview({ offset: 1 })).items).toEqual(changes.items.slice(1));
  expect((await preview({ to: undefined })).total).toBe(3);
  expect((await preview({ from: undefined })).total).toBe(3);
  const approval = await review();
  expect(await execute(db, actor, applyCustomerCorrections, approval)).toEqual({ updated: 2 });
  await expect(execute(db, actor, applyCustomerCorrections, approval)).rejects.toMatchObject({
    code: "conflict",
  });
  const audit = await db
    .select()
    .from(operationEvent)
    .where(
      and(
        eq(operationEvent.organizationId, selection.organizationId),
        eq(operationEvent.operation, applyCustomerCorrections.name)
      )
    );
  expect(audit.map((event) => event.recordId).sort()).toEqual([first.id, second.id].sort());
  expect(audit[0].batchId).toBeTruthy();
  expect(audit[1].batchId).toBe(audit[0].batchId);
  expect(await read(earlier.id)).toEqual(earlier);
  expect(await read(first.id, 1)).toEqual(first);
  for (const original of [first, second]) {
    expect(await read(original.id)).toEqual({
      ...original,
      version: 2,
      updatedAt: expect.any(String),
      customer: {
        ...original.customer,
        sourceVersion: 2,
        fields: { ...original.customer!.fields, city: "Brno", street: "" },
      },
    });
  }
});

it("rejects stale batches as a whole after locking and unlocking, a changed contact or a changed selection", async () => {
  const { actor, issue, read, move, review, preview, lock, other } = await setup();
  const first = await issue();
  const second = await issue("2025-03-08");
  await move();
  const approval = await review();
  const apply = (changes = {}) =>
    execute(db, actor, applyCustomerCorrections, { ...approval, ...changes });
  const conflict = { code: "conflict" };
  const invalid = { code: "invalid_input" };
  await expect(
    apply({ selected: [approval.selected[0], approval.selected[0]] })
  ).rejects.toMatchObject(invalid);
  await expect(apply({ selected: Array(51).fill(approval.selected[0]) })).rejects.toMatchObject(
    invalid
  );
  await expect(preview({ fields: ["note"] })).rejects.toMatchObject(invalid);
  await expect(preview({ from: "2025-04-01" })).rejects.toMatchObject(invalid);
  await expect(preview({ organizationId: other })).rejects.toMatchObject({ code: "not_found" });
  await expect(apply({ to: "2025-03-07" })).rejects.toMatchObject(conflict);
  await lock(second.id);
  expect((await preview()).items[1].excluded).toBe("locked");
  await expect(apply()).rejects.toMatchObject(conflict);
  await lock(second.id, false);
  await expect(apply()).rejects.toMatchObject(conflict);
  const afterUnlock = await review();
  await move(2);
  await expect(apply(afterUnlock)).rejects.toMatchObject(conflict);
  expect(await read(first.id)).toEqual(first);
});

it("enforces read and correction grants and excludes credited, cancelled and archived records", async () => {
  const profile = await setup();
  const { actor, organizationId, customer, selection, issue, move, review, preview } = profile;
  const credited = await issue();
  await issue();
  await execute(db, actor, issueCreditNote, {
    organizationId,
    id: credited.id,
    version: credited.version,
    paymentVersion: 0,
    issueDate: "2025-03-02",
    taxDate: "",
    requestId: randomUUID(),
    reason: "Vráceno",
    lines: [{ id: credited.items[0].id, netHalere: 1000 }],
  });
  await move();
  expect((await preview()).items.map((row) => row.excluded)).toEqual([
    "credited",
    null,
    "cancellation",
  ]);
  const approval = await review();
  const denied = { code: "access_denied" };
  const reader = await delegateGrant(profile, ["invoice:read", "directory:read"]);
  expect((await execute(db, reader, previewCustomerCorrections, selection)).total).toBe(3);
  await expect(execute(db, reader, applyCustomerCorrections, approval)).rejects.toMatchObject(
    denied
  );
  for (const scope of ["invoice:read", "directory:read"]) {
    const limited = await delegateGrant(profile, [scope, "invoice:corrections:write"]);
    await expect(execute(db, limited, previewCustomerCorrections, selection)).rejects.toMatchObject(
      denied
    );
    await expect(execute(db, limited, applyCustomerCorrections, approval)).rejects.toMatchObject(
      denied
    );
  }
  await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: customer.id,
    version: 2,
    archived: true,
  });
  await expect(execute(db, actor, applyCustomerCorrections, approval)).rejects.toMatchObject({
    code: "not_found",
  });
});
