import { expect, it } from "vitest";
import { maxNoticeLength, noticeComparison, parseBankNotice } from "../src/bank-notices.ts";

const air = `Dobrý den,

zůstatek na účtu Podnikatelský účet CZK číslo 000000-123457/3030 se zvýšil o částku 9 600,05 CZK. Dostupný zůstatek k 1.3.2024 v 00:01 je -3 205,02 CZK.

Pro úplnost uvádíme detaily této úhrady:

Příchozí úhrada z účtu Vzorová dílna číslo 789001/2010
Částka: 9 600,05 CZK
Datum zaúčtování: 29.2.2024
Variabilní symbol: 001234
Konstantní symbol: 0308
Specifický symbol: 1212
Zpráva pro příjemce: Provozovna Brno
Kód transakce: 995400001234`;

const fio = `zůstatek účtu 789001 se 1.3.2024 v 18:25 zvýšil o 400 CZK.
Další parametry
Typ pohybu: Okamžitá příchozí platba
Protistrana: 123457/3030 (Dílna)
ID pokynu: 98981155882
Variabilní symbol: 002
Konstantní symbol: 0
Zpráva pro příjemce: Díky!
Aktuální zůstatek: 0,00 CZK`;

it("keeps the recipient, booking day and leading zeroes, dropping the note, sender and balance", () => {
  const body = ("\ufeff" + air + "\ufeff")
    .replaceAll("\n", "\r\n")
    .replaceAll(" ", "\u00a0")
    .normalize("NFD");
  const parsed = parseBankNotice(body)!;
  expect(parsed).toEqual({
    bank: "Air Bank",
    account: "123457/3030",
    hasBalance: true,
    transfer: {
      amountHalere: 960005,
      variableSymbol: "001234",
      paidOn: "2024-02-29",
      reference: "995400001234",
      uncertainDirection: false,
    },
  });
  expect(parseBankNotice(air.replace("Částka: 9 600", "Částka: 9600"))).toEqual(parsed);
  expect(parseBankNotice(air.replace("Částka: 9 600", "Částka: 96 00"))).toBeNull();
  const revealed = parseBankNotice(body, true)!;
  expect(revealed.balance).toEqual({
    kind: "available",
    amountHalere: -320502,
    date: "2024-03-01",
    time: "00:01",
  });
  expect(noticeComparison(revealed)).toEqual({
    account: "123457/3030",
    amountHalere: 960005,
    variableSymbol: "001234",
    paidOn: "2024-02-29",
    externalId: "notice:123457/3030:995400001234",
  });
});

it("compares domestic payer accounts in memory without changing the public preview", () => {
  const preview = parseBankNotice(air)!;
  const registered = ["123457/3030", "000019-0000789001/2010"];
  for (const payer of ["000000-0000123457/3030", "0-123457/3030", "19-789001/2010"]) {
    const body = air.replace("789001/2010", payer);
    expect(parseBankNotice(body)).toStrictEqual(preview);
    const parsed = parseBankNotice(body, false, "3030", registered)!;
    expect(parsed).toStrictEqual({
      ...preview,
      transfer: { ...preview.transfer, ownTransfer: true },
    });
    expect(noticeComparison(parsed)).toBeNull();
  }
  for (const payer of ["789001/2010", "18-789001/2010", "19-789001/0100", "123457/0100"]) {
    const body = air.replace("789001/2010", payer);
    expect(parseBankNotice(body, false, "3030", registered)).toStrictEqual(preview);
  }
});

it("does not infer a symbol from a free text message or accept one on a second line", () => {
  const missing = air
    .replace("Variabilní symbol: 001234\n", "")
    .replace("Provozovna Brno", "VS 1122");
  expect(parseBankNotice(missing)?.transfer?.variableSymbol).toBe("");
  expect(noticeComparison(parseBankNotice(missing)!)).toBeNull();
  expect(parseBankNotice(missing.replace("VS 1122", "VS\nVariabilní symbol: 1122"))).toBeNull();
  expect(parseBankNotice(fio.replace("Díky!", "Díky!\nVariabilní symbol: 1122"))).toBeNull();
});

it("separates balance-only notices and debits from incoming transfers", () => {
  const daily =
    "dostupný zůstatek ke dni 29.2.2024 v 23:59 na účtu s názvem Provoz, číslo 123457/3030 je 1 200,02 CZK.";
  const debit = air
    .replace("zvýšil", "snížil")
    .replace("Příchozí úhrada z účtu", "Odchozí úhrada na účet")
    .replace("pro příjemce", "pro plátce");
  const out = fio
    .replace("zvýšil", "snížil")
    .replace("Okamžitá příchozí platba", "Bezhotovostní platba");
  for (const body of [daily, debit, out]) {
    expect(parseBankNotice(body)).not.toHaveProperty("balance");
    const result = parseBankNotice(body, true)!;
    expect(result.balance).toBeDefined();
    expect(result.transfer).toBeUndefined();
    expect(noticeComparison(result)).toBeNull();
  }
  expect(parseBankNotice(daily, true)?.balance).toMatchObject({
    amountHalere: 120002,
    date: "2024-02-29",
    time: "23:59",
  });
});

it("handles zero and unavailable balances without inventing timestamps", () => {
  expect(parseBankNotice(fio, true)).toMatchObject({
    bank: "Fio banka",
    account: "789001/2010",
    transfer: {
      amountHalere: 40000,
      variableSymbol: "002",
      paidOn: "2024-03-01",
      reference: "98981155882",
    },
    balance: { kind: "current", amountHalere: 0 },
  });
  const short = fio.split("Aktuální")[0].replace("002", "0");
  expect(parseBankNotice(short, true)).toMatchObject({
    hasBalance: false,
    transfer: { variableSymbol: "" },
  });
  expect(parseBankNotice(short, true)).not.toHaveProperty("balance");
});

it("never guesses a date or symbol from a short mBank notice", () => {
  const text =
    "12:19 mBank: Prichozi platba z uc. ...43210/0300 na uc. 12345678 castka 950,00 CZK; AV:VS 0002; Dostup.zust: 1234,09 CZK; Vlast.prostr: 1200,00 CZK.";
  const result = parseBankNotice(text, true)!;
  expect(result).toMatchObject({
    bank: "mBank",
    account: "12345678/6210",
    balance: { kind: "available", amountHalere: 123409 },
    transfer: { amountHalere: 95000, variableSymbol: "" },
  });
  expect(noticeComparison(result)).toBeNull();
  expect(parseBankNotice(text.replace("Prichozi", "Odchozi"))).toBeNull();
});

it("rejects foreign, contradictory, malformed, concatenated and quoted inputs", () => {
  for (const body of [
    "",
    "Dobrý den,",
    "a".repeat(maxNoticeLength + 1),
    "> " + air,
    air + "\n" + air,
    fio + "\n" + air,
    air + "\n" + fio,
    air.replace("zvýšil", "snížil"),
    air.replace("Příchozí úhrada z účtu", "Uvolnění blokovaných peněz"),
    air.replace("3030", "2010"),
    air.replace("9 600,05", "9 600,06"),
    air.replaceAll("CZK", "EUR"),
    air.replace("995400001234", ""),
    air.replace("29.2.2024", "29.2.2025"),
    air.replace("00:01", "24:00"),
    air.replace("001234", "01234567891"),
    air.replace("001234", "001234\nVariabilní symbol: 001234"),
    air.replace("Kód transakce", "Kód transakce: 995400001234\nKód transakce"),
    fio.replace("zvýšil", "snížil"),
    fio.replace("Okamžitá příchozí platba", "Platba kartou"),
    fio.replace("ID pokynu: 98981155882", ""),
    fio.replace("002", "002\nVariabilní symbol: 002"),
    ...["1,234", "01 23", "1234 567,00", "0,00", "-400", "90071992547409,92"].map((v) =>
      fio.replace("400 CZK", v + " CZK")
    ),
  ])
    expect(parseBankNotice(body, true)).toBeNull();
});

it("keeps a booked Air Bank receipt without a balance and a card hold without a receipt", () => {
  const noBalance = air.replace(/ Dostupný zůstatek k .+/, "");
  expect(parseBankNotice(noBalance, true)).toMatchObject({
    hasBalance: false,
    transfer: { amountHalere: 960005 },
  });
  const card =
    air.split("Příchozí úhrada")[0].replace("zvýšil", "snížil") +
    `Platba kartou (nezaúčtováno) v Obchod
Částka: 9 600,05 CZK
Karta: 450003******0099
Datum provedení: 1.3.2024
Kód transakce: 995400001235`;
  const result = parseBankNotice(card, true)!;
  expect(result.balance?.amountHalere).toBe(-320502);
  expect(result.transfer).toBeUndefined();
  expect(parseBankNotice(card.replace("snížil", "zvýšil"))).toBeNull();
});
