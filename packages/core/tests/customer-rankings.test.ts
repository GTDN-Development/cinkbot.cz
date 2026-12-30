import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { readCustomerRankings } from "../src/customer-billing-operations.ts";
import { setCustomerArchived, updateCustomer } from "../src/directory-operations.ts";
import {
  correctInvoice,
  issueCreditNote,
  issueInvoice,
  saveInvoiceDraft,
} from "../src/invoice-operations.ts";
import { reverseInvoicePayment } from "../src/invoice-payment-operations.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { customerBillingFixture } from "./customer-billing-fixture.ts";
import { db, delegateGrant } from "./profile-fixture.ts";

it("ranks all issued documents after credits and sums only positive balances per invoice", async () => {
  const { actor, organizationId, issue, customer, pay, write } = await customerBillingFixture();
  const rank = () => execute(db, actor, readCustomerRankings, { organizationId, period: "all" });
  await execute(db, actor, saveInvoiceDraft, write(1200));
  expect(await rank()).toEqual({
    today: "2041-01-01",
    from: null,
    to: "2041-01-01",
    invoiced: [],
    outstanding: [],
  });

  const original = await issue(1000);
  await pay(original, 400, "2040-12-14");
  await execute(db, actor, issueCreditNote, {
    organizationId,
    id: original.id,
    version: original.version,
    paymentVersion: 1,
    requestId: randomUUID(),
    issueDate: "2041-01-01",
    taxDate: "",
    reason: "Vrácené zboží",
    lines: [{ id: original.items[0].id, netHalere: 200 }],
  });
  const other = await issue(500);
  await pay(other, 500, "2040-12-10");
  await execute(db, actor, correctInvoice, {
    ...write(300),
    paymentVersion: 1,
    id: other.id,
    version: other.version,
  });
  const reversed = await issue(150);
  const payment = await pay(reversed, 150, "2040-12-03");
  await execute(db, actor, reverseInvoicePayment, {
    organizationId,
    id: reversed.id,
    version: reversed.version,
    paymentVersion: 1,
    paymentId: payment.id,
    requestId: randomUUID(),
  });
  const contact = { id: customer.id, name: customer.name };
  expect(await rank()).toMatchObject({
    invoiced: [{ ...contact, count: 4, amountHalere: "1250" }],
    outstanding: [{ ...contact, count: 2, amountHalere: "550" }],
  });
});

it("restricts only billing to the selected period, even at Prague New Year", async () => {
  const { actor, organizationId, issue, customer, create, pay } = await customerBillingFixture();
  const old = await issue(1300);
  await pay(old, 200, "2041-01-01");
  const other = await create();
  await issue(450, {
    customer: copyCustomer(organizationId, other),
    issueDate: "2041-01-01",
    dueDate: "2041-01-15",
  });
  const current = await execute(db, actor, readCustomerRankings, { organizationId });
  expect(current).toMatchObject({ from: "2041-01-01", to: "2041-01-01", today: "2041-01-01" });
  const oneDay = await execute(db, actor, readCustomerRankings, {
    organizationId,
    from: "2041-01-01",
    to: "2041-01-01",
  });
  expect(current).toEqual(oneDay);
  const previous = await execute(db, actor, readCustomerRankings, {
    organizationId,
    period: "previousYear",
  });
  expect(current.invoiced).toEqual([
    { id: other.id, name: other.name, count: 1, amountHalere: "450" },
  ]);
  expect(previous.invoiced).toEqual([
    { id: customer.id, name: customer.name, count: 1, amountHalere: "1300" },
  ]);
  expect(current.outstanding).toEqual(previous.outstanding);
  expect(current.outstanding.map((x) => x.amountHalere)).toEqual(["1100", "450"]);
});

it("ranks numerically across the filtered directory and uses current names even for namesakes", async () => {
  const { actor, organizationId, create, issue, customer, pay } = await customerBillingFixture();
  const rank = (search = "", archived = false) =>
    execute(db, actor, readCustomerRankings, { organizationId, search, archived, period: "all" });
  await issue(Number.MAX_SAFE_INTEGER);
  await issue(2);
  for (const value of [2, 9, 15, 20, 100, 120]) {
    const bill = await issue(value, { customer: copyCustomer(organizationId, await create()) });
    if (value === 120) await pay(bill, value, "2040-12-14");
  }
  const top = await rank("pekarna");
  expect(top.invoiced.map((row) => row.amountHalere)).toEqual([
    "9007199254740993",
    "120",
    "100",
    "20",
    "15",
  ]);
  expect(top.outstanding.map((row) => row.amountHalere)).toEqual([
    "9007199254740993",
    "100",
    "20",
    "15",
    "9",
  ]);
  const { archived: _, ...fields } = customer;
  const renamed = await execute(db, actor, updateCustomer, { ...fields, name: "Mlýn" });
  expect((await rank("MLYN")).invoiced).toEqual([{ ...top.invoiced[0], name: renamed.name }]);
  await execute(db, actor, setCustomerArchived, {
    organizationId,
    id: customer.id,
    version: renamed.version,
    archived: true,
  });
  expect((await rank()).invoiced[0].amountHalere).toBe("120");
  expect(await rank("Mlýn")).toMatchObject({ invoiced: [], outstanding: [] });
  expect((await rank("mlyn", true)).outstanding).toEqual([
    { ...top.outstanding[0], name: renamed.name },
  ]);
});

it("requires both scopes and isolates contacts, invoices and payment totals by profile", async () => {
  const profile = await customerBillingFixture();
  const { actor, organizationId, other, setup, pay, issue } = profile;
  const local = await issue(900);
  await pay(local, 100, "2040-12-02");
  const remote = await setup(other);
  const foreign = await execute(db, actor, issueInvoice, { ...remote.write(700), id: local.id });
  await pay(foreign, 700, "2040-12-03");
  for (const scope of ["directory:read", "invoice:read"]) {
    const restricted = await delegateGrant(profile, [scope]);
    await expect(
      execute(db, restricted, readCustomerRankings, { organizationId })
    ).rejects.toMatchObject({ code: "access_denied" });
  }
  const reader = await delegateGrant(profile, ["invoice:read", "directory:read"]);
  const result = await execute(db, reader, readCustomerRankings, { organizationId, period: "all" });
  expect(result.invoiced).toMatchObject([{ id: profile.customer.id, amountHalere: "900" }]);
  expect(result.outstanding).toMatchObject([{ id: profile.customer.id, amountHalere: "800" }]);
  expect(JSON.stringify(result)).not.toContain("Private");
  await expect(
    execute(db, reader, readCustomerRankings, { organizationId: other })
  ).rejects.toMatchObject({ code: "access_denied" });
});
