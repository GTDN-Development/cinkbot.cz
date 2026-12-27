import { afterEach, expect, it, vi } from "vitest";
import { maxBankMailBytes, verifyBankMail } from "../src/bank-mail.ts";
import { parseBankNotice } from "../src/bank-notices.ts";
import { mockBankDns, signedNotice } from "./signed-notice.ts";

const recipient = "bank-a1684d66@example.test";
const other = "bank-b8f4eee0@example.test";
const notice = [
  "Dobrý den,",
  "",
  "zůstatek na účtu Zkušební číslo 123456/3030 se zvýšil o částku 25,50 CZK. Dostupný zůstatek k 5.3.2025 v 11:35 je 2 025,50 CZK.",
  "Pro úplnost uvádíme detaily této úhrady:",
  "Příchozí úhrada z účtu Ateliér číslo 654321/2010",
  "Částka: 25,50 CZK",
  "Datum zaúčtování: 5.3.2025",
  "Variabilní symbol: 00009",
  "Kód transakce: 412345678901",
].join("\n");

afterEach(() => {
  vi.restoreAllMocks();
});

it("verifies the raw signed Air Bank 8bit message before extracting a single text body", async () => {
  const dns = mockBankDns();
  const sentAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  const raw = await signedNotice(recipient, notice, sentAt);
  const mail = await verifyBankMail(raw, recipient);
  expect(mail).toEqual({ bankCode: "3030", sentAt, text: notice + "\n" });
  expect(parseBankNotice(mail!.text, true)).toMatchObject({
    account: "123456/3030",
    transfer: { amountHalere: 2550, variableSymbol: "00009" },
    balance: { amountHalere: 202550, kind: "available" },
  });
  expect(dns).toHaveBeenCalledExactlyOnceWith("ab._domainkey.airbank.cz");
});

it("requires a fresh signed Date, a single exact sender and the signed envelope recipient", async () => {
  mockBankDns();
  const check = (args: Parameters<typeof signedNotice>) =>
    signedNotice(...args).then((raw) => verifyBankMail(raw, recipient));
  expect(await check([other, notice])).toBeNull();
  expect(await check([recipient + ", " + other, notice])).toBeNull();
  expect(await check([recipient, notice, new Date(Date.now() - 73 * 3_600_000)])).toBeNull();
  expect(await check([recipient, notice, new Date(Date.now() + 6 * 60_000)])).toBeNull();
  expect(await check([recipient, notice, new Date("invalid")])).toBeNull();
  expect(await check([recipient, notice, undefined, { from: "newsletter@airbank.cz" }])).toBeNull();
  for (const field of ["Date", "To", "Subject"]) {
    const sign = ["Date", "To", "From", "Subject"].filter((name) => name !== field);
    expect(await check([recipient, notice, undefined, { sign }])).toBeNull();
  }
});

it("rejects duplicated headers, unsigned MIME changes and ambiguous recipients", async () => {
  mockBankDns();
  const raw = await signedNotice(recipient, notice);
  for (const extra of [
    "From: info@airbank.cz",
    "To: " + other,
    "Cc: " + other,
    "Resent-To: " + recipient,
    "Date: " + new Date().toUTCString(),
    "Subject: druhý",
    "Content-Type: text/html",
    "Content-Transfer-Encoding: base64",
    "Content-Disposition: attachment",
  ]) {
    const changed = Buffer.concat([Buffer.from(extra + "\r\n"), raw]);
    expect(await verifyBankMail(changed, recipient)).toBeNull();
  }
  for (const changed of [
    raw.toString().replace("text/plain", "text/html"),
    raw.toString().replace("8bit", "quoted-printable"),
    raw.toString().replace('utf-8"', 'iso-8859-2"'),
  ])
    expect(await verifyBankMail(Buffer.from(changed), recipient)).toBeNull();
});

it("rejects an unsigned message, a partial body signature and altered transfer fields", async () => {
  mockBankDns();
  const raw = await signedNotice(recipient, notice);
  const unsigned = Buffer.from(
    "Authentication-Results: bank.example; dkim=pass header.d=airbank.cz\r\n" +
      raw.toString().slice(raw.indexOf("\r\nDate: ") + 2)
  );
  expect(await verifyBankMail(unsigned, recipient)).toBeNull();
  const limited = await signedNotice(recipient, notice, undefined, { maxBodyLength: 10 });
  expect(await verifyBankMail(limited, recipient)).toBeNull();
  expect(
    await verifyBankMail(Buffer.from(raw.toString().replace("00009", "00008")), recipient)
  ).toBeNull();
  expect(
    await verifyBankMail(Buffer.from(raw.toString().replace(recipient, other)), other)
  ).toBeNull();
});

it("decodes quoted-printable and base64 only with signed MIME metadata", async () => {
  mockBankDns();
  const sign = ["From", "To", "Date", "Subject", "Content-Type", "Content-Transfer-Encoding"];
  const text = "Žádná změna.";
  const base64 = Buffer.from(text).toString("base64");
  const encoded = await signedNotice(recipient, base64, undefined, { sign, encoding: "base64" });
  expect((await verifyBankMail(encoded, recipient))?.text?.trim()).toBe(text);
  const quoted = await signedNotice(recipient, "=C5=BD=C3=A1dn=C3=A1 zm=C4=9Bna.", undefined, {
    sign,
    encoding: "quoted-printable",
  });
  expect((await verifyBankMail(quoted, recipient))?.text?.trim()).toBe(text);
  const unsigned = await signedNotice(recipient, base64, undefined, { encoding: "base64" });
  expect(await verifyBankMail(unsigned, recipient)).toBeNull();
});

it("rejects oversized or malformed input and never resolves an unapproved domain", async () => {
  const dns = mockBankDns();
  for (const raw of [
    Buffer.alloc(0),
    Buffer.alloc(maxBankMailBytes + 1, 32),
    Buffer.from("foo\r\n\r\nbar"),
    await signedNotice(recipient, notice, undefined, { domain: "example.test" }),
  ]) {
    expect(await verifyBankMail(raw, recipient)).toBeNull();
  }
  expect(dns).not.toHaveBeenCalled();
});

it("distinguishes a transient lookup failure from an unusable or missing key", async () => {
  const dns = mockBankDns();
  const raw = await signedNotice(recipient, notice);
  dns.mockRejectedValueOnce(Object.assign(new Error(), { code: "ETIMEOUT" }));
  await expect(verifyBankMail(raw, recipient)).rejects.toThrow("Temporary bank signature failure");
  dns.mockResolvedValueOnce([]);
  expect(await verifyBankMail(raw, recipient)).toBeNull();
  dns.mockResolvedValueOnce([["v=DKIM1; p="], ["duplicate"]]);
  expect(await verifyBankMail(raw, recipient)).toBeNull();
});
