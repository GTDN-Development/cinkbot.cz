import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { readDashboard, readOverview } from "../src/dashboard-operations.ts";
import { readInvoiceActivity } from "../src/invoice-list-operations.ts";
import { issueCreditNote, saveInvoiceDraft } from "../src/invoice-operations.ts";
import { recordInvoicePayment, reverseInvoicePayment } from "../src/invoice-payment-operations.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import type { ReportPeriod } from "../src/report-period.ts";
import { customerBillingFixture } from "./customer-billing-fixture.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

it("fills the selected calendar through today in Prague, including an empty leap day", async () => {
  vi.setSystemTime(new Date("2040-03-11T23:30:00Z"));
  const { actor, organizationId } = await fixture();
  const cases: [ReportPeriod, number, string, string][] = [
    ["month", 12, "2040-03-01", "2040-03-12"],
    ["previousMonth", 29, "2040-02-01", "2040-02-29"],
    ["quarter", 3, "2040-01", "2040-03"],
    ["previousQuarter", 3, "2039-10", "2039-12"],
    ["year", 3, "2040-01", "2040-03"],
    ["previousYear", 12, "2039-01", "2039-12"],
    ["rollingYear", 13, "2039-03", "2040-03"],
    ["fiveYears", 5, "2036", "2040"],
    ["all", 1, "2040", "2040"],
  ];
  for (const [period, length, first, last] of cases) {
    const { dashboard } = await execute(db, actor, readOverview, { organizationId, period });
    expect(dashboard).toMatchObject({ period, today: "2040-03-12", refundCount: 0 });
    const { months, years, ...report } = await execute(db, actor, readDashboard, {
      organizationId,
      period,
    });
    expect(report).toEqual(dashboard);
    expect(months).toHaveLength(12);
    expect(years).toHaveLength(5);
    expect(dashboard.rows).toHaveLength(length);
    expect(dashboard.rows[0].period).toBe(first);
    expect(dashboard.rows.at(-1)?.period).toBe(last);
    for (const row of dashboard.rows) {
      expect(row).toMatchObject({
        invoiceCount: 0,
        paymentCount: 0,
        invoicedHalere: "0",
        receivedHalere: "0",
      });
    }
  }
});

it("uses the exact issue window for all customers and keeps current balances independent", async () => {
  // The shared fixture starts at 2041-01-01 in Prague. Only part of January 2040 is in range.
  const { actor, organizationId, issue, create, write, setup, other } =
    await customerBillingFixture();
  const read = async (period: ReportPeriod) =>
    (await execute(db, actor, readOverview, { organizationId, period })).dashboard;
  await issue(900, { issueDate: "2040-01-01" });
  await issue(100, { issueDate: "2040-01-02" });
  for (const price of [50, 40, 30, 20, 10]) {
    await issue(price, { customer: copyCustomer(organizationId, await create()) });
  }
  await issue(400, { issueDate: "2041-01-02", dueDate: "2041-01-02" });
  await execute(db, actor, saveInvoiceDraft, write(1200));
  await (await setup(other)).issue(5000);
  const rolling = await read("rollingYear");
  expect(rolling.rows[0]).toMatchObject({ period: "2040-01", invoicedHalere: "100" });
  expect(rolling.rows.at(-1)).toMatchObject({ period: "2041-01", invoiceCount: 0 });
  expect(rolling.customerCount).toBe(6);
  expect(rolling.topCustomers.map((row) => row.amountHalere)).toEqual([
    "100",
    "50",
    "40",
    "30",
    "20",
  ]);
  expect(rolling.draftCount).toBe(1);
  const current = await read("year");
  expect(current.customerCount).toBe(0);
  expect(current.topCustomers).toEqual([]);
  expect(current.outstanding).toEqual({ count: 8, amountHalere: "1550" });
  expect(rolling.outstanding).toEqual(current.outstanding);
  const calendar = await execute(db, actor, readDashboard, { organizationId });
  expect(calendar.months[0].invoicedHalere).toBe("0");
  expect(calendar.topCustomers).toEqual([]);
  expect(calendar).toMatchObject(current);
  const custom = await execute(db, actor, readDashboard, {
    organizationId,
    from: "2040-01-02",
    to: "2040-01-02",
  });
  expect(custom).toMatchObject({
    period: "custom",
    from: "2040-01-02",
    to: "2040-01-02",
    rows: [{ period: "2040-01-02", invoicedHalere: "100" }],
    totals: { count: 1, grossHalere: "100" },
    topCustomers: [{ count: 1, amountHalere: "100" }],
    outstanding: current.outstanding,
    months: calendar.months,
    years: calendar.years,
  });
  const long = await execute(db, actor, readDashboard, {
    organizationId,
    from: "2038-12-31",
    to: "2041-01-01",
  });
  expect(long.rows.map((row) => row.period)).toEqual(["2038", "2039", "2040", "2041"]);
});

it("counts refunds as payments, excludes reversals and starts all history at the first receipt", async () => {
  const { actor, organizationId, issue, pay } = await customerBillingFixture();
  const original = await issue(1000);
  await pay(original, 900, "2035-12-31");
  const key = { organizationId, id: original.id, version: original.version };
  await execute(db, actor, issueCreditNote, {
    ...key,
    paymentVersion: 1,
    requestId: randomUUID(),
    issueDate: "2040-12-30",
    taxDate: "",
    reason: "Sleva",
    lines: [{ id: original.items[0].id, netHalere: 400 }],
  });
  await execute(db, actor, recordInvoicePayment, {
    ...key,
    paymentVersion: 2,
    requestId: randomUUID(),
    refund: true,
    amountHalere: 300,
    paidOn: "2041-01-01",
    method: "bank",
  });
  const another = await issue(200);
  const reversed = await pay(another, 100, "2041-01-01");
  await execute(db, actor, reverseInvoicePayment, {
    organizationId,
    id: another.id,
    version: another.version,
    paymentVersion: 1,
    paymentId: reversed.id,
    requestId: randomUUID(),
  });
  await pay(another, 50, "2041-01-01", 2);
  const { dashboard, settings } = await execute(db, actor, readOverview, {
    organizationId,
    period: "month",
  });
  expect(settings).toBeNull();
  expect(dashboard.refundCount).toBe(1);
  expect(dashboard.rows).toEqual([
    {
      period: "2041-01-01",
      paymentCount: 2,
      receivedHalere: "-250",
      invoiceCount: 0,
      invoicedHalere: "0",
    },
  ]);
  const { dashboard: history } = await execute(db, actor, readOverview, {
    organizationId,
    period: "all",
  });
  expect(history.rows).toHaveLength(7);
  expect(history.rows[0]).toMatchObject({ period: "2035", receivedHalere: "900" });
  expect(history.rows[5]).toMatchObject({ period: "2040", invoicedHalere: "800", invoiceCount: 3 });
  expect(history.topCustomers[0].amountHalere).toBe("800");
  for (const window of [
    {},
    { period: "month" },
    { period: "all" },
    { period: "previousYear" },
    { from: "2040-12-30", to: "2041-01-01" },
  ]) {
    const input = { organizationId, ...window };
    const report = await execute(db, actor, readDashboard, input);
    expect(report).toMatchObject((await execute(db, actor, readOverview, input)).dashboard);
    const { today, from, to, totals } = report;
    expect({ today, from, to, ...totals }).toEqual(
      await execute(db, actor, readInvoiceActivity, input)
    );
  }
});

it("restricts setup to the owner's UI session even when the owner delegates dashboard access", async () => {
  const owner = await fixture();
  const input = { organizationId: owner.organizationId, period: "year" };
  const result = await execute(db, owner.actor, readOverview, input);
  expect(result.settings?.nextNumber).toBe(1);
  for (const role of ["clerk", "accountant"]) {
    const { actor, organizationId } = await fixture(role);
    const overview = await execute(db, actor, readOverview, { ...input, organizationId });
    expect(overview.settings).toBeNull();
  }
  const delegate = await delegateGrant(owner, ["dashboard:read", "supplier:read"]);
  const web = { ...owner.actor, surface: "webmcp" as const };
  for (const actor of [delegate, web]) {
    await expect(execute(db, actor, readOverview, input)).rejects.toMatchObject({
      code: "access_denied",
    });
  }
});
