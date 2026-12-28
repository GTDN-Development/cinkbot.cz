import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { expect, it } from "vitest";
import * as database from "@cinkbot/db";
import { readOwnerDashboard } from "../src/dashboard-operations.ts";
import { createCatalogItem } from "../src/directory-operations.ts";
import { listInvoiceEmails } from "../src/invoice-email-operations.ts";
import {
  correctInvoice,
  issueInvoice,
  listInvoiceRows,
  prepareInvoice,
  readInvoice,
  readInvoicePage,
  readInvoiceForPdf,
  readInvoiceForEdit,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { listInvoicePayments } from "../src/invoice-payment-operations.ts";
import { execute } from "../src/operations.ts";
import { searchWorkspace } from "../src/workspace-search.ts";
import { customerBillingFixture } from "./customer-billing-fixture.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

function countReads() {
  const { createDatabase: _, ...schema } = database;
  const reads: string[] = [];
  const logged = drizzle(db.$client, {
    schema,
    logger: {
      logQuery(query) {
        if (/^\s*(?:select|with)\b/i.test(query)) reads.push(query);
      },
    },
  });
  return { logged, reads };
}

it("shares reads across dashboard sections and search categories", async () => {
  const { actor, organizationId, issue } = await customerBillingFixture();
  const issued = await issue(2500);
  const { logged, reads } = countReads();

  const overview = await execute(logged, actor, readOwnerDashboard, { organizationId });
  expect(overview.dashboard.recent[0].id).toBe(issued.id);
  expect(overview.settings).toBeNull();
  // Authorization, activity, balances, customer lists, profile. No next-number query.
  expect(reads.splice(0).length).toBeLessThanOrEqual(5);

  const result = await execute(logged, actor, searchWorkspace, {
    organizationId,
    search: "Pekárna",
  });
  expect(result.items.map((row) => row.id)).toContain(issued.id);
  expect(reads.length).toBeLessThanOrEqual(2); // authorization and all three groups
});

it("keeps the normal editor, issue, retry and detail paths within their read budgets", async () => {
  const profile = await customerBillingFixture();
  const { actor, organizationId, write, pay } = profile;
  const { logged, reads } = countReads();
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

  const pdf = await execute(logged, actor, readInvoiceForPdf, { organizationId, id: request.id });
  expect(pdf).toEqual({ invoice: issued, latestVersion: 1 });
  const pdfReads = reads.splice(0);
  expect(pdfReads).toHaveLength(2);
  expect(pdfReads[1]).not.toMatch(/invoice_change|invoice_payment|invoice_tag|recurring_invoice/);

  const key = { organizationId, id: request.id };
  expect((await execute(logged, actor, readInvoicePage, key)).payments).toEqual([]);
  expect(reads.splice(0)).toHaveLength(2); // no history until the first payment
  await pay(issued, 2500, "2040-12-05");
  const history = await execute(db, actor, listInvoicePayments, key);
  const page = await execute(logged, actor, readInvoicePage, key);
  expect(reads.splice(0)).toHaveLength(3); // authorization, document, payment history
  expect(page.payments).toEqual(history.items);
  expect(page.detail.settlement).toEqual(history.settlement);

  const editor = await execute(logged, actor, readInvoiceForEdit, key);
  expect(reads.splice(0)).toHaveLength(2);
  expect(editor).toMatchObject({ invoice: issued, paidHalere: 2500 });

  await execute(logged, actor, listInvoiceRows, { organizationId });
  expect(reads.splice(0)).toHaveLength(3); // authorization, totals, visible rows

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

it("requires both permissions and the same profile to read payment notes with an invoice", async () => {
  const profile = await customerBillingFixture();
  const { actor, organizationId, other, issue, pay } = profile;
  const invoice = await issue(500);
  await pay(invoice, 500, "2040-12-05");
  const key = { organizationId, id: invoice.id };
  for (const scope of ["invoice:read", "invoice:payments:read"] as const) {
    const limited = await delegateGrant(profile, [scope]);
    await expect(execute(db, limited, readInvoicePage, key)).rejects.toMatchObject({
      code: "access_denied",
    });
  }
  await expect(
    execute(db, actor, readInvoicePage, { ...key, organizationId: other })
  ).rejects.toMatchObject({ code: "not_found" });
});

it("requires both invoice read and write access for the editor", async () => {
  const profile = await customerBillingFixture();
  const { actor, organizationId, other, issue } = profile;
  const { id } = await issue(500);
  for (const scope of ["invoice:read", "invoice:write"]) {
    const limited = await delegateGrant(profile, [scope]);
    await expect(
      execute(db, limited, readInvoiceForEdit, { organizationId, id })
    ).rejects.toMatchObject({
      code: "access_denied",
    });
  }
  await expect(
    execute(db, actor, readInvoiceForEdit, { organizationId: other, id })
  ).rejects.toMatchObject({ code: "not_found" });
});

it("keeps the PDF representation scoped and audited as read_invoice", async () => {
  const profile = await customerBillingFixture();
  const { actor, organizationId, other, issue } = profile;
  const invoice = await issue(500);
  const key = { organizationId, id: invoice.id };
  const denied = { code: "access_denied" };
  const outsider = await fixture();
  await expect(execute(db, outsider.actor, readInvoiceForPdf, key)).rejects.toMatchObject(denied);
  await expect(
    execute(db, actor, readInvoiceForPdf, { ...key, organizationId: other })
  ).rejects.toMatchObject({ code: "not_found" });
  const limited = await delegateGrant(profile, ["directory:read"]);
  await expect(execute(db, limited, readInvoiceForPdf, key)).rejects.toMatchObject(denied);
  const granted = await delegateGrant(profile, ["invoice:read"]);
  const rest = { ...granted, surface: "rest" as const };
  await expect(execute(db, rest, readInvoiceForPdf, key)).resolves.toEqual({
    invoice,
    latestVersion: 1,
  });
  const audit = await db
    .select()
    .from(database.operationEvent)
    .where(eq(database.operationEvent.grantId, rest.oauth.grantId));
  expect(audit).toMatchObject([
    { operation: "read_invoice", surface: "rest", recordId: invoice.id },
  ]);
});

it("links agent reads to the invoice and a payment write to its own record", async () => {
  const profile = await customerBillingFixture();
  const { actor, organizationId, issue, pay } = profile;
  const invoice = await issue(500);
  const payment = await pay(invoice, 500, "2040-12-05");
  const key = { organizationId, id: invoice.id.toUpperCase() };
  const mcp = await delegateGrant(profile, ["invoice:read"]);
  const webmcp = { ...actor, surface: "webmcp" as const };
  await execute(db, mcp, readInvoice, key);
  await execute(db, webmcp, listInvoiceEmails, key);
  await execute(db, webmcp, listInvoicePayments, key);
  const events = await db
    .select()
    .from(database.operationEvent)
    .where(eq(database.operationEvent.organizationId, organizationId));
  expect(events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        operation: "read_invoice",
        recordId: invoice.id,
        grantId: mcp.oauth.grantId,
      }),
      expect.objectContaining({
        operation: "list_invoice_emails",
        recordId: invoice.id,
        surface: "webmcp",
      }),
      expect.objectContaining({
        operation: "list_invoice_payments",
        recordId: invoice.id,
        surface: "webmcp",
      }),
      expect.objectContaining({ operation: "record_invoice_payment", recordId: payment.id }),
    ])
  );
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
  const key = { organizationId, id: request.id };
  expect(await execute(db, actor, readInvoiceForEdit, key)).toMatchObject({
    invoice: saved,
    defaultUnit: "ks",
    paidHalere: 0,
    profileStampId: null,
  });
  await expect(execute(db, actor, readInvoiceForPdf, key)).resolves.toEqual({
    invoice: saved,
    latestVersion: 1,
  });
  await expect(execute(db, actor, readInvoiceForPdf, { ...key, version: 1 })).rejects.toMatchObject(
    { code: "not_found" }
  );
});

it("preserves safe-integer amounts, nullable fields and timestamps in aggregated revisions", async () => {
  const profile = await customerBillingFixture();
  const { actor, organizationId, write } = profile;
  const request = write(1);
  const [line] = request.invoice.items;
  line.priceHalere = 99_999_999_999_999;
  line.quantity = "90";
  const original = await execute(db, actor, issueInvoice, request);
  expect(original.totals.grossHalere).toBe(8_999_999_999_999_910);
  const corrected = await execute(db, actor, correctInvoice, {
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
  const key = { organizationId, id: request.id };
  for (const version of [undefined, 1, 2]) {
    await expect(execute(db, actor, readInvoiceForPdf, { ...key, version })).resolves.toEqual({
      invoice: version === 1 ? original : corrected,
      latestVersion: 2,
    });
  }
  await expect(execute(db, actor, readInvoiceForPdf, { ...key, version: 3 })).rejects.toMatchObject(
    { code: "not_found" }
  );
});
