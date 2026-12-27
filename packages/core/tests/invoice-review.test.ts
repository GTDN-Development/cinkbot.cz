import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { member } from "@cinkbot/db";
import { createCustomer } from "../src/directory-operations.ts";
import { prepareInvoiceEmail } from "../src/invoice-email-operations.ts";
import {
  correctInvoice,
  exportInvoices,
  getIssuedRevision,
  issueCreditNote,
  issueInvoice,
  listInvoices,
  prepareInvoice,
  previewInvoiceCorrection,
  readInvoice,
  readInvoiceForEdit,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { recordInvoicePayment } from "../src/invoice-payment-operations.ts";
import {
  listInvoiceNotes,
  saveInvoiceNote,
  setInvoiceLock,
} from "../src/invoice-review-operations.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

const conflict = { code: "conflict" };
const denied = { code: "access_denied" };

async function example() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const coworker = async (role: "clerk" | "accountant") => {
    const { actor, other } = await fixture();
    const memberId = randomUUID();
    await db
      .insert(member)
      .values({ id: memberId, organizationId, userId: actor.userId, role, createdAt: new Date() });
    return { actor, memberId, organizationId, other };
  };
  const accountant = await coworker("accountant");
  const clerk = await coworker("clerk");
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Knihkupectví"),
    ico: "01234567",
    street: "U Lesa 8",
    city: "Písek",
    postalCode: "397 01",
    email: "sender@example.test",
  });
  const customer = await execute(db, actor, createCustomer, {
    organizationId,
    name: "Dílna",
    email: "billing@example.test",
  });
  const input = {
    ...(await execute(db, actor, prepareInvoice, { organizationId })),
    customer: copyCustomer(organizationId, customer),
    paymentMethod: "cash" as const,
    items: [
      {
        id: randomUUID(),
        sourceId: null,
        sourceVersion: null,
        name: "Přednáška",
        unit: "ks",
        quantity: "1",
        priceHalere: 10000,
        description: "",
        vatRate: 0,
      },
    ],
  };
  const key = { organizationId, id: randomUUID() };
  const issued = await execute(db, actor, issueInvoice, {
    ...key,
    invoice: input,
    version: 0,
    requestId: randomUUID(),
  });
  const lock = {
    ...key,
    version: issued.version,
    lockVersion: 0,
    locked: true,
    requestId: randomUUID(),
  };
  const unlock = { ...lock, lockVersion: 1, locked: false, requestId: randomUUID() };
  const preview = { ...key, version: issued.version, invoice: { ...input, note: "Změna" } };
  const correction = { ...preview, requestId: randomUUID() };
  const note = { ...key, noteId: randomUUID(), text: "Neveřejné podklady pro účetní", version: 0 };
  return {
    ...profile,
    key,
    accountant,
    clerk,
    issued,
    lock,
    unlock,
    input,
    correction,
    preview,
    note,
  };
}

it("locks only the reviewed revision, preserves payments and rejects stale corrections and unlocks", async () => {
  const { actor, key, clerk, accountant, lock, unlock, issued, preview, correction } =
    await example();
  const agent = await delegateGrant(clerk, ["invoice:corrections:write"]);
  await execute(db, clerk.actor, previewInvoiceCorrection, preview);
  await expect(execute(db, clerk.actor, setInvoiceLock, lock)).rejects.toMatchObject(denied);
  const [first, retry] = await Promise.all([
    execute(db, accountant.actor, setInvoiceLock, lock),
    execute(db, accountant.actor, setInvoiceLock, lock),
  ]);
  expect(retry).toEqual(first);
  expect(first).toMatchObject({ lockVersion: 1, lockedAt: expect.any(String) });
  expect(
    await execute(db, actor, listInvoices, { organizationId: key.organizationId })
  ).toMatchObject({
    items: [{ lockedAt: first.lockedAt, version: issued.version }],
  });
  await expect(execute(db, actor, setInvoiceLock, lock)).rejects.toMatchObject(conflict);
  await expect(execute(db, accountant.actor, correctInvoice, correction)).rejects.toMatchObject(
    denied
  );
  for (const writer of [
    actor,
    clerk.actor,
    agent,
    { ...agent, surface: "rest" as const },
    { ...clerk.actor, surface: "webmcp" as const },
  ]) {
    await expect(execute(db, writer, previewInvoiceCorrection, preview)).rejects.toMatchObject(
      conflict
    );
    await expect(execute(db, writer, correctInvoice, correction)).rejects.toMatchObject(conflict);
  }
  await execute(db, clerk.actor, recordInvoicePayment, {
    ...key,
    version: issued.version,
    amountHalere: 5000,
    paymentVersion: 0,
    requestId: randomUUID(),
    paidOn: issued.issueDate,
    method: "cash",
  });
  expect(await execute(db, actor, readInvoiceForEdit, key)).toBeNull();
  const detail = await execute(db, actor, readInvoice, key);
  expect(detail.invoice).toEqual(issued);
  expect(detail.settlement?.paidHalere).toBe(5000);
  expect(detail.events).toMatchObject([
    { type: "locked", actor: "Test", version: 1, lockVersion: 1, at: first.lockedAt },
    { type: "issued", version: 1 },
  ]);
  await expect(execute(db, clerk.actor, setInvoiceLock, unlock)).rejects.toMatchObject(denied);
  await execute(db, actor, setInvoiceLock, unlock);
  expect((await execute(db, actor, readInvoiceForEdit, key))?.invoice.id).toBe(key.id);
  const second = { ...lock, lockVersion: 2, requestId: randomUUID() };
  await execute(db, accountant.actor, setInvoiceLock, second);
  await expect(execute(db, actor, setInvoiceLock, unlock)).rejects.toMatchObject(conflict);
  await expect(
    execute(db, actor, setInvoiceLock, { ...unlock, requestId: randomUUID() })
  ).rejects.toMatchObject(conflict);
  await execute(db, actor, setInvoiceLock, { ...unlock, lockVersion: 3, requestId: randomUUID() });
  await execute(db, clerk.actor, correctInvoice, correction);
  await expect(
    execute(db, actor, setInvoiceLock, { ...lock, lockVersion: 4, requestId: randomUUID() })
  ).rejects.toMatchObject(conflict);
  const after = await execute(db, actor, readInvoice, key);
  expect(after.lockedAt).toBeNull();
  expect(after.events.map((event) => event.type)).toEqual([
    "corrected",
    "unlocked",
    "locked",
    "unlocked",
    "locked",
    "issued",
  ]);
  expect((await execute(db, actor, readInvoice, { ...key, version: 1 })).invoice).toEqual(issued);
});

it("serializes an accountant lock with a concurrent correction", async () => {
  const { actor, key, accountant, lock, clerk, correction } = await example();
  const results = await Promise.allSettled([
    execute(db, accountant.actor, setInvoiceLock, lock),
    execute(db, clerk.actor, correctInvoice, correction),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.find((result) => result.status === "rejected")?.reason).toMatchObject(conflict);
  const detail = await execute(db, actor, readInvoice, key);
  expect(detail.invoice.version).toBe(detail.lockedAt ? 1 : 2);
});

it("keeps notes on a locked document private, versioned and editable only by the author", async () => {
  const { actor, other, key, accountant, clerk, lock, issued, note } = await example();
  const reader = await delegateGrant(accountant, ["invoice:read"]);
  const annotator = await delegateGrant(accountant, ["invoice:notes:write"]);
  const reviewer = await delegateGrant(accountant, ["invoice:notes:read", "invoice:locks:write"]);
  await expect(execute(db, reader, setInvoiceLock, lock)).rejects.toMatchObject(denied);
  await execute(db, reviewer, setInvoiceLock, lock);
  await expect(execute(db, reader, listInvoiceNotes, key)).rejects.toMatchObject(denied);
  await expect(execute(db, reviewer, saveInvoiceNote, note)).rejects.toMatchObject(denied);
  await expect(execute(db, annotator, listInvoiceNotes, key)).rejects.toMatchObject(denied);
  await expect(execute(db, actor, saveInvoiceNote, { ...note, text: "  " })).rejects.toMatchObject({
    code: "invalid_input",
  });
  const first = await execute(db, annotator, saveInvoiceNote, note);
  expect(await execute(db, annotator, saveInvoiceNote, note)).toEqual(first);
  const update = { ...note, version: first.version, text: note.text + " po úpravě" };
  await expect(execute(db, actor, saveInvoiceNote, update)).rejects.toMatchObject(denied);
  await execute(db, accountant.actor, saveInvoiceNote, update);
  await expect(
    execute(db, accountant.actor, saveInvoiceNote, { ...update, text: "Zastaralý text" })
  ).rejects.toMatchObject(conflict);
  expect(await execute(db, reviewer, listInvoiceNotes, key)).toMatchObject({
    items: [{ id: note.noteId, author: "Test", text: update.text, version: 2, own: true }],
  });
  expect(await execute(db, clerk.actor, listInvoiceNotes, key)).toMatchObject({
    items: [{ own: false }],
  });
  await execute(db, clerk.actor, saveInvoiceNote, { ...note, noteId: randomUUID() });
  expect((await execute(db, actor, listInvoiceNotes, key)).items).toHaveLength(2);
  await expect(
    execute(db, actor, listInvoiceNotes, { ...key, organizationId: other })
  ).rejects.toMatchObject({ code: "not_found" });
  expect(await getIssuedRevision(db, key)).toEqual(issued);
  for (const response of [
    await execute(db, reader, readInvoice, key),
    await execute(db, actor, listInvoices, { organizationId: key.organizationId }),
    await execute(db, actor, prepareInvoiceEmail, key),
    await execute(db, actor, exportInvoices, {
      organizationId: key.organizationId,
      from: issued.issueDate,
      to: issued.issueDate,
    }),
  ]) {
    expect(JSON.stringify(response)).not.toContain(note.text);
  }
  await db.delete(member).where(eq(member.id, accountant.memberId));
  await expect(execute(db, reviewer, listInvoiceNotes, key)).rejects.toMatchObject(denied);
  await expect(execute(db, accountant.actor, saveInvoiceNote, update)).rejects.toMatchObject(
    denied
  );
});

it("refuses draft notes and locks, and removing a lock never overrides permanent credit protection", async () => {
  const { actor, key, input, lock, issued, note, correction, unlock } = await example();
  const draft = await execute(db, actor, saveInvoiceDraft, {
    organizationId: key.organizationId,
    id: randomUUID(),
    invoice: input,
    version: 0,
    requestId: randomUUID(),
  });
  await expect(execute(db, actor, setInvoiceLock, { ...lock, id: draft.id })).rejects.toMatchObject(
    conflict
  );
  await expect(
    execute(db, actor, saveInvoiceNote, { ...note, id: draft.id })
  ).rejects.toMatchObject(conflict);
  await execute(db, actor, setInvoiceLock, lock);
  const credit = await execute(db, actor, issueCreditNote, {
    ...key,
    requestId: randomUUID(),
    version: issued.version,
    paymentVersion: 0,
    issueDate: issued.issueDate,
    taxDate: "",
    reason: "Sleva",
    lines: [{ id: input.items[0].id, netHalere: 1000 }],
  });
  await execute(db, actor, setInvoiceLock, unlock);
  await expect(execute(db, actor, correctInvoice, correction)).rejects.toMatchObject(conflict);
  await execute(db, actor, setInvoiceLock, { ...lock, id: credit.id, requestId: randomUUID() });
  await execute(db, actor, setInvoiceLock, { ...unlock, id: credit.id, requestId: randomUUID() });
  await expect(
    execute(db, actor, correctInvoice, { ...correction, id: credit.id })
  ).rejects.toMatchObject(conflict);
});
