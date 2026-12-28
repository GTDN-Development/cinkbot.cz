import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bankConnection, bankTransaction, member, operationEvent } from "@cinkbot/db";
import {
  changeBankConnection,
  listBankBalances,
  listBankConnections,
} from "../src/bank-connections.ts";
import { receiveBankMail } from "../src/bank-ingestion.ts";
import { createBankSmtpServer } from "../src/bank-smtp.ts";
import {
  readBankOverview,
  suggestBankInvoices,
  listBankTransactions,
  reviewBankTransaction,
  importTestTransaction,
} from "../src/bank-operations.ts";
import { createCustomer } from "../src/directory-operations.ts";
import { issueInvoice, prepareInvoice } from "../src/invoice-operations.ts";
import {
  listInvoicePayments,
  recordInvoicePayment,
  reverseInvoicePayment,
} from "../src/invoice-payment-operations.ts";
import { copyCustomer } from "../src/invoice.ts";
import { execute, listNotifications } from "../src/index.ts";
import { readSupplierSettings, updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, fixture } from "./profile-fixture.ts";
import { mockBankDns, signedNotice as sign } from "./signed-notice.ts";

beforeEach(() => {
  vi.stubEnv("CINKBOT_BANK_MAIL_DOMAIN", "aviza.example.test");
  vi.stubEnv("CINKBOT_TEST_TRANSACTIONS", undefined);
  mockBankDns();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// Email Date only records whole seconds. Sign on the next tick after opt-in.
const signedNotice = (to: string, body: string, at = new Date(Date.now() + 1000)) =>
  sign(to, body, at);
const account = "123457/3030";
const paidOn = "2025-03-05";
function daily(time: string, amount: string) {
  return (
    "dostupný zůstatek ke dni 5.3.2025 v " +
    time +
    " na účtu s názvem Dílna, číslo " +
    account +
    " je " +
    amount +
    " CZK."
  );
}

async function example(autoMatch = true, trackBalance = true, registered = account) {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const scope = { organizationId };
  await execute(db, actor, updateSupplierSettings, {
    ...defaultSupplierSettings(organizationId, "Školení"),
    ico: "01234567",
    street: "U Lesa 8",
    city: "Písek",
    postalCode: "397 01",
    bankAccount: registered,
    additionalBankAccounts: ["7654322/0100"],
  });
  const customer = await execute(db, actor, createCustomer, { organizationId, name: "Pekárna" });
  const issued = await execute(db, actor, issueInvoice, {
    ...scope,
    id: randomUUID(),
    requestId: randomUUID(),
    version: 0,
    invoice: {
      ...(await execute(db, actor, prepareInvoice, scope)),
      customer: copyCustomer(organizationId, customer),
      paymentMethod: "bank",
      issueDate: "2025-03-01",
      dueDate: "2025-03-15",
      items: [
        {
          id: randomUUID(),
          sourceId: null,
          sourceVersion: null,
          quantity: "1",
          vatRate: 0,
          name: "Přednáška",
          description: "",
          unit: "ks",
          priceHalere: 420050,
        },
      ],
    },
  });
  const invoiceKey = { ...scope, id: issued.id, version: issued.version };
  const get = async () => (await execute(db, actor, listBankConnections, scope))[0];
  const { id } = await execute(db, actor, changeBankConnection, {
    action: "connect",
    ...scope,
    account: registered,
    autoMatch,
    trackBalance,
  });
  const route = { ...scope, id, version: 1 };
  const { address } = await get();
  const text = [
    "zůstatek na účtu Dílna číslo " +
      account +
      " se zvýšil o částku 4 200,50 CZK. Dostupný zůstatek k 5.3.2025 v 10:34 je 18 096,70 CZK.",
    "Příchozí úhrada z účtu Ateliér číslo 789001/2010",
    "Částka: 4 200,50 CZK",
    "Datum zaúčtování: 5.3.2025",
    "Variabilní symbol: " + issued.variableSymbol,
    "Kód transakce: 810000000003",
  ].join("\n");
  const receive = async (body = text, to = address, at?: Date) =>
    receiveBankMail(db, to, await signedNotice(to, body, at));
  return {
    ...profile,
    scope,
    route,
    get,
    invoiceKey,
    address,
    text,
    receive,
    payments: () => execute(db, actor, listInvoicePayments, { ...scope, id: issued.id }),
    inbox: () => execute(db, actor, listBankTransactions, scope),
    balances: () => execute(db, actor, listBankBalances, scope),
  };
}

it("delivers over SMTP, retries a transient verification failure and acknowledges after commit", async () => {
  const { address, text, payments, balances, get, inbox } = await example();
  const server = createBankSmtpServer(db);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const listener = server.server.address();
    if (!listener || typeof listener === "string") throw new Error();
    const client = nodemailer.createTransport({
      host: "127.0.0.1",
      port: listener.port,
      ignoreTLS: true,
    });
    const send = (raw: Buffer, to = address) =>
      client.sendMail({ envelope: { from: "relay@example.test", to: [to] }, raw });
    const raw = await signedNotice(address, text);
    await expect(send(raw, "unknown@example.test")).rejects.toMatchObject({ responseCode: 550 });
    await expect(
      send(Buffer.from(raw.toString().replace("810000000003", "810000000004")))
    ).rejects.toMatchObject({ responseCode: 550 });
    mockBankDns().mockRejectedValueOnce(Object.assign(new Error(), { code: "ETIMEOUT" }));
    await expect(send(raw)).rejects.toMatchObject({ responseCode: 451 });
    expect(await get()).toMatchObject({
      activatedAt: expect.any(String),
      lastReceivedAt: null,
      lastMatchedAt: null,
    });
    expect((await inbox()).items).toHaveLength(0);
    await expect(send(raw)).resolves.toMatchObject({ accepted: [address] });
    expect((await get()).lastMatchedAt).toEqual(expect.any(String));
    expect(await payments()).toMatchObject({
      items: [{ autoMatched: true, actor: "Automaticky z bankovního avíza" }],
      settlement: { paidHalere: 420050, status: "paid" },
    });
    expect(await balances()).toEqual([
      {
        account,
        amountHalere: 1809670,
        asOf: "2025-03-05T10:34",
        kind: "available",
        conflict: false,
      },
    ]);
  } finally {
    await new Promise<void>((resolve) => server.close(resolve));
  }
});

it("serializes concurrent delivery, detects id conflicts and never re-posts a reversed receipt", async () => {
  const { address, text, payments, balances, actor, scope, invoiceKey, receive, get, inbox } =
    await example();
  const raw = await signedNotice(address, text);
  expect(
    await Promise.all([receiveBankMail(db, address, raw), receiveBankMail(db, address, raw)])
  ).toEqual([true, true]);
  const { items } = await inbox();
  expect(items).toMatchObject([{ source: "airbank", status: "matched", invoiceId: invoiceKey.id }]);
  expect(
    await db.$count(
      operationEvent,
      and(
        eq(operationEvent.organizationId, scope.organizationId),
        eq(operationEvent.surface, "bank")
      )
    )
  ).toBe(1);
  await receive(text.replaceAll("4 200,50", "1 200,50").replace("10:34", "10:35"));
  expect((await get()).problem).toBe("conflict");
  expect((await balances())[0].asOf).toBe("2025-03-05T10:34");
  await execute(db, actor, reverseInvoicePayment, {
    ...invoiceKey,
    paymentVersion: 1,
    paymentId: items[0].paymentId!,
    requestId: randomUUID(),
  });
  expect(await receive()).toBe(true);
  expect((await inbox()).items).toMatchObject([{ status: "reversed" }]);
  expect((await payments()).settlement).toMatchObject({ paidHalere: 0, paymentVersion: 2 });
});

it("recognizes the same recipient despite padding, including a retry of an old receipt", async () => {
  const padded = "0000123457/3030";
  const { receive, text, inbox, payments, scope, get } = await example(true, true, padded);
  await receive(text.replace(account, "000000-" + account));
  const { items } = await inbox();
  expect(items).toMatchObject([
    { account: padded, status: "matched", externalId: padded + ":810000000003" },
  ]);
  // The original receiver used the account as printed on the notice in its ID.
  await db
    .update(bankTransaction)
    .set({ externalId: account + ":810000000003", account })
    .where(
      and(
        eq(bankTransaction.organizationId, scope.organizationId),
        eq(bankTransaction.id, items[0].id)
      )
    );
  await receive();
  await receive(text.replace(account, "00123457/3030"));
  expect((await inbox()).items).toHaveLength(1);
  expect((await payments()).settlement).toMatchObject({ paidHalere: 420050, paymentVersion: 1 });
  expect((await get()).problem).toBeNull();
  await receive(text.replaceAll("4 200,50", "1 200,50"));
  expect((await get()).problem).toBe("conflict");
  await receive(text.replace(account, "19-" + account));
  expect((await get()).problem).toBe("account");
});

it("keeps the active route and balance when only padding changes and rejects duplicate accounts", async () => {
  const { actor, scope, receive, address, get, balances } = await example();
  await receive(daily("10:27", "120"));
  const settings = await execute(db, actor, readSupplierSettings, scope);
  const padded = "000000-0000123457/3030";
  await expect(
    execute(db, actor, updateSupplierSettings, {
      ...settings,
      additionalBankAccounts: [padded],
    })
  ).rejects.toMatchObject({ code: "invalid_input" });
  const saved = await execute(db, actor, updateSupplierSettings, {
    ...settings,
    bankAccount: padded,
  });
  expect(saved.bankAccount).toBe(account);
  expect((await get()).address).toBe(address);
  expect(await balances()).toMatchObject([{ amountHalere: 12000 }]);
});

it("holds internal transfers for review despite an exact match and still updates the balance", async () => {
  const { actor, text, scope, receive, payments, inbox, balances } = await example();
  const internal = text.replace("789001/2010", "000000-0007654322/0100");
  expect(await receive(internal)).toBe(true);
  expect(await receive(internal)).toBe(true);
  const primary = text.replace("789001/2010", account).replace("810000000003", "810000000004");
  expect(await receive(primary)).toBe(true);
  const { items } = await inbox();
  expect(items).toHaveLength(2);
  for (const item of items) {
    expect(item).toMatchObject({ status: "pending", reason: "own_transfer", paymentId: null });
    expect(await execute(db, actor, suggestBankInvoices, { ...scope, id: item.id })).toEqual([]);
  }
  const stored = await db
    .select()
    .from(bankTransaction)
    .where(eq(bankTransaction.organizationId, scope.organizationId));
  expect(JSON.stringify(stored)).not.toContain("7654322/0100");
  expect((await payments()).items).toHaveLength(0);
  expect((await balances())[0].amountHalere).toBe(1809670);

  // The same base number at another bank is an external payment.
  const external = text
    .replace("789001/2010", "7654322/2010")
    .replace("810000000003", "810000000005");
  expect(await receive(external)).toBe(true);
  expect((await payments()).settlement.status).toBe("paid");
});

it("keeps an exact transfer for owner review without balance consent and hides the simulator", async () => {
  const { actor, scope, other, route, text, invoiceKey, receive, balances, payments, inbox } =
    await example(false, false);
  await receive();
  const { items } = await inbox();
  expect(items).toMatchObject([{ status: "pending", reason: "manual" }]);
  expect((await payments()).items).toHaveLength(0);
  expect((await execute(db, actor, listNotifications, scope)).items).toMatchObject([
    { kind: "payment", detail: "airbank", target: items[0].id },
  ]);
  expect(await balances()).toEqual([]);
  expect(
    (await db.select().from(bankConnection).where(eq(bankConnection.id, route.id)))[0]
  ).toMatchObject({ balanceHalere: null, balanceAsOf: null });
  await expect(
    execute(db, actor, importTestTransaction, {
      ...scope,
      account,
      externalId: "abc",
      amountHalere: 10,
      paidOn,
      variableSymbol: "1",
    })
  ).rejects.toMatchObject({ code: "access_denied" });
  await expect(
    execute(db, actor, changeBankConnection, {
      ...route,
      organizationId: other,
      action: "disconnect",
    })
  ).rejects.toMatchObject({ code: "conflict" });
  await execute(db, actor, changeBankConnection, {
    ...route,
    action: "update",
    autoMatch: true,
    trackBalance: true,
  });
  await receive(text);
  expect(await balances()).toEqual([]);
  expect((await payments()).items).toHaveLength(0);
  await execute(db, actor, reviewBankTransaction, {
    ...scope,
    id: items[0].id,
    action: "match",
    invoiceId: invoiceKey.id,
    version: invoiceKey.version,
    paymentVersion: 0,
  });
  expect((await payments()).items).toHaveLength(1);
});

it("keeps only the latest unambiguous balance and erases it on opt-out", async () => {
  const { receive, balances, actor, route, get, inbox } = await example();
  await receive(daily("10:26", "8 100,10"));
  await receive(daily("9:59", "1"));
  expect((await balances())[0].amountHalere).toBe(810010);
  await receive(daily("10:26", "500"));
  expect(await balances()).toMatchObject([{ amountHalere: null, conflict: true }]);
  expect((await get()).problem).toBe("balance_conflict");
  await receive(daily("11:01", "-100,00"));
  expect(await balances()).toMatchObject([{ amountHalere: -10000, conflict: false }]);
  expect((await get()).problem).toBeNull();
  expect((await inbox()).items).toHaveLength(0);
  await execute(db, actor, changeBankConnection, {
    ...route,
    action: "update",
    trackBalance: false,
    autoMatch: true,
  });
  await receive(daily("11:02", "250"));
  expect(await balances()).toEqual([]);
  expect(
    (await db.select().from(bankConnection).where(eq(bankConnection.id, route.id)))[0]
  ).toMatchObject({
    balanceHalere: null,
    balanceAsOf: null,
    balanceKind: null,
    balanceConflict: false,
  });
});

it("refuses stale, misrouted or unrecognized mail, revoked routes and removed accounts", async () => {
  const { actor, scope, route, address, text, receive, get, inbox, balances } = await example();
  expect(await receive(text, address, new Date(Date.now() - 120_000))).toBe(false);
  await receive(text.replace(account, "123458/3030"));
  expect((await get()).problem).toBe("account");
  await receive("unknown");
  expect((await get()).problem).toBe("format");
  expect((await inbox()).items).toHaveLength(0);
  expect(await balances()).toEqual([]);
  await receive(daily("10:27", "120"));
  expect((await get()).problem).toBe("format");
  await execute(db, actor, changeBankConnection, {
    ...route,
    version: (await get()).version,
    action: "acknowledge",
  });
  expect((await get()).problem).toBeNull();
  await execute(db, actor, changeBankConnection, {
    ...route,
    version: (await get()).version,
    action: "rotate",
  });
  expect(await receive()).toBe(false);
  const updated = await get();
  expect(updated.address).not.toEqual(address);
  await expect(
    execute(db, actor, changeBankConnection, { ...route, action: "disconnect" })
  ).rejects.toMatchObject({ code: "conflict" });
  expect(await receiveBankMail(db, updated.address, await signedNotice(address, text))).toBe(false);
  const settings = await execute(db, actor, readSupplierSettings, scope);
  await execute(db, actor, updateSupplierSettings, { ...settings, bankAccount: "654338/3030" });
  expect(await receive(text, updated.address)).toBe(false);
  expect(await get()).toBeUndefined();
});

it("checks the live owner role and keeps balances, controls and addresses out of agent access", async () => {
  const { actor, scope, memberId, receive, balances, get } = await example();
  await receive();
  await expect(
    execute(db, { ...actor, surface: "webmcp" }, listBankBalances, scope)
  ).rejects.toMatchObject({ code: "access_denied" });
  await db.update(member).set({ role: "accountant" }).where(eq(member.id, memberId));
  expect(await receive()).toBe(false);
  await expect(balances()).rejects.toMatchObject({ code: "access_denied" });
  await expect(get()).rejects.toMatchObject({ code: "access_denied" });
});

it("flags a possible manual duplicate even when it happens to equal the remainder", async () => {
  const { actor, invoiceKey, receive, inbox, text, payments } = await example();
  await execute(db, actor, recordInvoicePayment, {
    ...invoiceKey,
    paymentVersion: 0,
    requestId: randomUUID(),
    amountHalere: 210025,
    method: "bank",
    paidOn,
  });
  await receive(text.replaceAll("4 200,50", "2 100,25"));
  await receive(
    text.replace(/Variabilní symbol: \d+\n/, "").replace("810000000003", "810000000004")
  );
  const { items } = await inbox();
  expect(items.map((i) => i.reason).sort()).toEqual(["missing_symbol", "possible_duplicate"]);
  expect((await payments()).settlement.paidHalere).toBe(210025);
});

it("never retroactively opts in a queued message and never posts an outgoing transfer", async () => {
  const { route, actor, address, text, inbox, payments, balances, receive } = await example(
    false,
    false
  );
  const oldDate = new Date(Date.now() - 10_000);
  // A pre-existing address whose owner has just enabled both features.
  await db
    .update(bankConnection)
    .set({ activatedAt: new Date(oldDate.getTime() - 2000) })
    .where(eq(bankConnection.id, route.id));
  await execute(db, actor, changeBankConnection, {
    ...route,
    action: "update",
    autoMatch: true,
    trackBalance: true,
  });
  await receive(text, address, oldDate);
  expect(await balances()).toEqual([]);
  expect((await inbox()).items).toMatchObject([{ reason: "manual", status: "pending" }]);
  await receive(
    text
      .replace("zvýšil", "snížil")
      .replace("Příchozí úhrada z účtu", "Odchozí úhrada na účet")
      .replace("810000000003", "810000000005")
  );
  expect((await balances())[0].amountHalere).toBe(1809670);
  expect((await inbox()).items).toHaveLength(1);
  expect((await payments()).items).toHaveLength(0);
});

it("blocks unregistered accounts, preview-only banks and messages after disconnect or shutdown", async () => {
  const { actor, scope, route, get, receive, inbox, balances } = await example();
  for (const candidate of ["123458/3030", "7654322/0100"]) {
    await expect(
      execute(db, actor, changeBankConnection, {
        ...scope,
        action: "connect",
        account: candidate,
        autoMatch: true,
        trackBalance: true,
      })
    ).rejects.toMatchObject({ code: "invalid_input" });
  }
  await receive();
  await execute(db, actor, changeBankConnection, { ...route, action: "disconnect" });
  expect(await get()).toBeUndefined();
  expect(await receive()).toBe(false);
  expect(await balances()).toEqual([]);
  expect((await inbox()).items).toHaveLength(1);
  vi.stubEnv("CINKBOT_BANK_MAIL_DOMAIN", undefined);
  await expect(get()).rejects.toMatchObject({ code: "access_denied" });
  await expect(inbox()).rejects.toMatchObject({ code: "access_denied" });
  expect(await receive()).toBe(false);
});

it("does not automatically book the same signed notice after reopening an automatic match", async () => {
  const { actor, scope, receive, payments, inbox, balances } = await example();
  await receive();
  const [item] = (await inbox()).items;
  const { id, status, paymentId, paymentVersion, invoiceVersion } = item;
  expect(status).toBe("matched");
  const reopened = await execute(db, actor, reviewBankTransaction, {
    ...scope,
    id,
    status,
    paymentId,
    paymentVersion,
    invoiceVersion,
    action: "reopen",
  });
  expect(reopened).toMatchObject({ reason: "reopened", status: "pending", reviewVersion: 1 });
  expect(await receive()).toBe(true);
  expect((await inbox()).items).toEqual([reopened]);
  expect(await execute(db, actor, readBankOverview, scope)).toEqual({
    pending: 1,
    balances: await balances(),
  });
  expect((await payments()).settlement).toMatchObject({ paidHalere: 0, paymentVersion: 2 });
});
