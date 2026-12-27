import { z } from "zod";
import { airbank } from "./bank-notices/airbank.ts";
import { creditas } from "./bank-notices/creditas.ts";
import { csob } from "./bank-notices/csob.ts";
import { fio } from "./bank-notices/fio.ts";
import { kb } from "./bank-notices/kb.ts";
import { mbank } from "./bank-notices/mbank.ts";
import { moneta } from "./bank-notices/moneta.ts";
import { raiffeisen } from "./bank-notices/raiffeisen.ts";
import { sporitelna } from "./bank-notices/sporitelna.ts";
import { unicredit } from "./bank-notices/unicredit.ts";
import { halere, type BalanceFields } from "./bank-notices/fields.ts";

const banks = [
  ["3030", "Air Bank", airbank],
  ["2250", "Banka CREDITAS", creditas],
  ["0800", "Česká spořitelna", sporitelna],
  ["0300", "ČSOB", csob],
  ["2010", "Fio banka", fio],
  ["0100", "Komerční banka", kb],
  ["6210", "mBank", mbank],
  ["0600", "MONETA Money Bank", moneta],
  ["5500", "Raiffeisenbank", raiffeisen],
  ["2700", "UniCredit Bank", unicredit],
] as const;

export const noticeBanks = banks.map(([, name]) => name);
export const maxNoticeLength = 32_768;

export type BankNotice = {
  bank: string;
  account: string;
  hasBalance: boolean;
  balance?: { kind: BalanceFields["kind"]; amountHalere: number; date?: string; time?: string };
  transfer?: {
    amountHalere: number;
    paidOn?: string;
    variableSymbol: string;
    reference?: string;
    uncertainDirection: boolean;
    ownTransfer?: true;
  };
};

function calendarDate(value: string) {
  const match = value.match(/^(\d{1,2})\. ?(\d{1,2})\. ?([1-9]\d{3})$/);
  if (!match) return;
  const [, day, month, year] = match;
  const iso = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
  if (z.iso.date().safeParse(iso).success) return iso;
}

// Input is one decoded text body. A recognized layout is never proof of origin.
// Only return an allowlist of typed fields, never payer names, messages or the raw text.
export function parseBankNotice(
  raw: string,
  showBalance = false,
  expectedCode?: string,
  ownAccounts: readonly string[] = []
): BankNotice | null {
  if (
    !raw ||
    raw.length > maxNoticeLength ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(raw)
  )
    return null;
  const lines = raw
    .normalize("NFC")
    .replace(/[\u00a0\u2009\u202f]/g, " ")
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (
    !lines.length ||
    lines.length > 200 ||
    lines.some((line) => line.length > 1000 || line.startsWith(">"))
  )
    return null;
  const text = lines.join("\n");
  let result: BankNotice | null = null;
  for (const [code, bank, parse] of banks) {
    if (expectedCode && code !== expectedCode) continue;
    const fields = parse(text, ownAccounts);
    if (!fields) continue;
    if (result || !fields.account.endsWith("/" + code)) return null;
    const account = fields.account.replace(/^0{1,6}-/, "");
    if (!/^(?:\d{1,6}-)?\d{2,10}\/\d{4}$/.test(account) && !/^\d{3}\*{3}\d{3}\/0600$/.test(account))
      return null;
    result = { bank, account, hasBalance: !!fields.balance };
    if (fields.balance) {
      const { amount, kind, date, time } = fields.balance;
      const amountHalere = halere(amount);
      const asOf = date ? calendarDate(date) : undefined;
      if (
        amountHalere === undefined ||
        (date && !asOf) ||
        (time && !/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(time))
      )
        return null;
      if (showBalance) result.balance = { kind, amountHalere, date: asOf, time };
    }
    if ("amount" in fields) {
      const amountHalere = halere(fields.amount);
      const paidOn = fields.date ? calendarDate(fields.date) : undefined;
      const variableSymbol = fields.symbol ?? "";
      if (
        !amountHalere ||
        amountHalere < 0 ||
        (fields.date && !paidOn) ||
        !/^\d{0,10}$/.test(variableSymbol)
      )
        return null;
      result.transfer = {
        amountHalere,
        paidOn,
        variableSymbol,
        reference: fields.reference,
        uncertainDirection: !!fields.uncertainDirection,
      };
      if ("ownTransfer" in fields && fields.ownTransfer) result.transfer.ownTransfer = true;
    }
  }
  return result;
}

// A missing reference still permits read-only comparison. Never synthesize one
// from amount, VS and day, which may coincide for two legitimate payments.
export function noticeComparison({ account, transfer }: BankNotice) {
  if (
    !transfer?.paidOn ||
    !transfer.variableSymbol ||
    transfer.ownTransfer ||
    transfer.uncertainDirection ||
    account.includes("*")
  )
    return null;
  const { reference, amountHalere, variableSymbol, paidOn } = transfer;
  return {
    account,
    amountHalere,
    variableSymbol,
    paidOn,
    ...(reference && { externalId: "notice:" + account + ":" + reference }),
  };
}
