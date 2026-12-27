import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { expect, it } from "vitest";
import * as database from "@cinkbot/db";
import { createCatalogItem } from "../src/directory-operations.ts";
import {
  correctInvoice,
  issueInvoice,
  prepareInvoice,
  readInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { execute } from "../src/operations.ts";
import { customerBillingFixture } from "./customer-billing-fixture.ts";
import { db, fixture } from "./profile-fixture.ts";

it("keeps the normal editor, issue, retry and detail paths within their read budgets", async () => {
  const { actor, organizationId, write } = await customerBillingFixture();
  const { createDatabase: _, ...schema } = database;
  const reads: string[] = [];
  const logged = drizzle(db.$client, {
    schema,
    logger: {
      logQuery(query) {
        if (/^select /i.test(query)) reads.push(query);
      },
    },
  });
  // Count actual SELECTs, including one UI authorization lookup per operation.
  await execute(logged, actor, prepareInvoice, { organizationId });
  expect(reads.splice(0)).toHaveLength(2);

  const request = write(2500);
  const issued = await execute(logged, actor, issueInvoice, request);
  expect(reads.splice(0)).toHaveLength(3); // authorization, form state, sequence
  await expect(execute(logged, actor, issueInvoice, request)).resolves.toEqual(issued);
  expect(reads.splice(0)).toHaveLength(2);

  const detail = await execute(logged, actor, readInvoice, { organizationId, id: request.id });
  expect(reads.splice(0)).toHaveLength(2);
  expect(detail.invoice).toEqual(issued);
  expect(detail.events).toEqual([expect.objectContaining({ type: "issued", version: 1 })]);

  const item = await execute(db, actor, createCatalogItem, {
    organizationId,
    name: "Konzultace",
    unit: "hod",
    priceHalere: 2500,
  });
  const linked = write(2500);
  const line = { ...linked.invoice.items[0], sourceId: item.id, sourceVersion: item.version };
  await execute(logged, actor, issueInvoice, {
    ...linked,
    invoice: { ...linked.invoice, items: [line, { ...line, id: randomUUID() }] },
  });
  expect(reads).toHaveLength(3);
  expect(reads[1]).toContain("catalog_item");
});

it("can save a first draft without settings, an existing document, a receipt or a customer", async () => {
  const { actor, organizationId } = await fixture();
  const invoice = await execute(db, actor, prepareInvoice, { organizationId });
  const request = {
    organizationId,
    id: randomUUID(),
    requestId: randomUUID(),
    version: 0,
    invoice,
  };
  const saved = await execute(db, actor, saveInvoiceDraft, request);
  expect(saved).toMatchObject({ version: 1, customer: null, supplier: invoice.supplier });
  await expect(execute(db, actor, saveInvoiceDraft, request)).resolves.toEqual(saved);
});

it("preserves safe-integer amounts, nullable fields and timestamps in aggregated revisions", async () => {
  const { actor, organizationId, write } = await customerBillingFixture();
  const request = write(1);
  const [line] = request.invoice.items;
  line.priceHalere = 99_999_999_999_999;
  line.quantity = "90";
  const original = await execute(db, actor, issueInvoice, request);
  expect(original.totals.grossHalere).toBe(8_999_999_999_999_910);
  await execute(db, actor, correctInvoice, {
    ...request,
    version: 1,
    requestId: randomUUID(),
    invoice: { ...request.invoice, note: "Změna" },
  });
  const detail = await execute(db, actor, readInvoice, {
    organizationId,
    id: request.id,
    version: 1,
  });
  expect(detail.invoice).toEqual(original);
  expect(detail.events[1]).toMatchObject({ type: "issued", at: original.issuedAt });
});
