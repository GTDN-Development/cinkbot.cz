import { expect, it } from "vitest";
import { paymentQrPayload } from "@cinkbot/core/invoice";

it("encodes the CZK amount and preserves leading zeroes in the variable symbol", () => {
  expect(paymentQrPayload("123/0600", 45_000, "0123456789")).toBe(
    "SPD*1.0*ACC:CZ9106000000000000000123*AM:450.00*CC:CZK*X-VS:0123456789"
  );
});

it("converts the ČNB example accounts to IBAN and omits an absent symbol", () => {
  expect(paymentQrPayload("123457/0710", 1, null)).toBe(
    "SPD*1.0*ACC:CZ4907100000000000123457*AM:0.01*CC:CZK"
  );
  expect(paymentQrPayload("19-2000145399/0800", 999_999_999, null)).toBe(
    "SPD*1.0*ACC:CZ6508000000192000145399*AM:9999999.99*CC:CZK"
  );
  expect(paymentQrPayload("178124-4159/0710", 101, null)).toBe(
    "SPD*1.0*ACC:CZ6907101781240000004159*AM:1.01*CC:CZK"
  );
});

it("pads a single-digit check value and treats leading zeroes in domestic parts consistently", () => {
  expect(paymentQrPayload("000000-0000000035/0710", 100, "0")).toBe(
    "SPD*1.0*ACC:CZ0807100000000000000035*AM:1.00*CC:CZK*X-VS:0"
  );
});

it("rejects malformed accounts and checks the prefix and account number independently", () => {
  for (const account of [
    "",
    "123457",
    "123457/710",
    "123457/0000",
    "123457/0710*AM:999",
    "0000019-123457/0710",
    "00000123457/0710",
    "00/0710",
    "01/0710",
    "18-123457/0710",
    "19-123458/0710",
  ]) {
    expect(paymentQrPayload(account, 100, null), account).toBeNull();
  }
});

it("omits the entire payment if an amount or symbol cannot be represented", () => {
  for (const amount of [-1, 0, 0.1, 1_000_000_000, NaN, Infinity]) {
    expect(paymentQrPayload("123457/0710", amount, null)).toBeNull();
  }
  for (const symbol of ["", "12345678901", " 12", "1.5", "1*AM:9", "2\n"]) {
    expect(paymentQrPayload("123457/0710", 100, symbol)).toBeNull();
  }
});
