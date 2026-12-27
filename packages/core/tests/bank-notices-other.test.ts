import { noticeComparison, parseBankNotice } from "../src/bank-notices.ts";
import { expect, it } from "vitest";
import { creditas } from "../src/bank-notices/creditas.ts";
import { moneta } from "../src/bank-notices/moneta.ts";
import { raiffeisen } from "../src/bank-notices/raiffeisen.ts";
import { unicredit } from "../src/bank-notices/unicredit.ts";

const rb = `Vážená klientko, vážený kliente,
na účtě byla provedena následující příchozí platba:
Datum a čas
7. 4. 2026 11:52
Na účet
17-222222/5500Dílna
Částka v měně účtu
+4.222,80 CZK
Z účtu
333333/2010Ateliér
Variabilní symbol
00035
Zpráva pro příjemce
Oprava kola
Disponibilní zůstatek po pohybu
-3.364,00 CZK`;

const uc = `Dobrý den,
na Vašem účtu č. 444444 (CZK) Provoz právě proběhla transakce s následujícími údaji:
Částka: 8,520.50 CZK
Číslo účtu protistrany: 0-333333/2010
Název účtu protistrany: Ateliér
Variabilní symbol: 00035
Specifický symbol:
Detaily transakce: Montáž regálu
Datum: 07.04.2026 11:52:15
S pozdravem,
Vaše UniCredit Bank`;

const cr = `Hezký den,
zůstatek na účtu 555555/2250 se zvýšil o částku 4 222,80 CZK (Příchozí úhrada). Disponibilní zůstatek 08.04.2026 00:01 je 16 000,00 CZK.
Detail platby:
- změna na účtu: 555555/2250
- účet protistrany: 333333 - banka protistrany: 2010 - datum: 07.04.2026 23:59
- částka: 4 222,80 CZK
- VS: 00035 - disponibilní zůstatek: 16 000,00 CZK
Vaše Banka CREDITAS`;

const mo = `Přišly peníze
Účet:
888***777
Datum:
07.04.2026
Částka:
4 222,80 Kč
Popis:
OKAMŽITÁ ÚHRADA, DOM-AVIZO:72430 ATELIÉR, VS: 00035
Od:
333333/2010
Disponibilní zůstatek:
16 000,00 Kč
Účetní zůstatek:
18 501,00 Kč`;

it("reads the Raiffeisen recipient, strips grouping and keeps a negative available balance", () => {
  expect(raiffeisen(rb)).toEqual({
    account: "17-222222/5500",
    amount: "4222,80",
    symbol: "00035",
    date: "7. 4. 2026",
    balance: { kind: "available", amount: "-3364,00" },
  });
  const short = rb.split("\nVariabilní symbol")[0].replace("Na účet\n", "Na účet     ");
  expect(raiffeisen(short)).toEqual({
    account: "17-222222/5500",
    amount: "4222,80",
    date: "7. 4. 2026",
  });
  expect(raiffeisen(rb.replace("příchozí", "odchozí"))).toBeNull();
  expect(raiffeisen(rb.replace("+4", "-4"))).toBeNull();
  expect(raiffeisen(rb.replace("4.222", "42.22"))).toBeNull();
  expect(raiffeisen(rb.replace("Oprava kola", "Variabilní symbol 501"))).toBeNull();
  expect(raiffeisen(rb.replace("5500", "0100"))).toBeNull();
});

it("marks unsigned UniCredit values as ambiguous and enforces US separators", () => {
  expect(unicredit(uc)).toEqual({
    account: "444444/2700",
    amount: "8520,50",
    date: "07.04.2026",
    symbol: "00035",
    uncertainDirection: true,
  });
  expect(unicredit(uc.replace("8,520.50", "+14.25").replace(": 00035", ":"))).toEqual({
    account: "444444/2700",
    amount: "14,25",
    date: "07.04.2026",
  });
  for (const invalid of ["-8,520.50", "8.520,50", "8,52.50", "8 520.50", "0.00", "1.5"]) {
    expect(unicredit(uc.replace("8,520.50", invalid))).toBeNull();
  }
  expect(unicredit(uc.replace("Montáž regálu", "Variabilní symbol: 3"))).toBeNull();
  expect(unicredit(uc.replace("Datum:", "Datum splatnosti:"))).toBeNull();
});

it("cross-checks both CREDITAS sections and keeps the separate balance timestamp", () => {
  expect(creditas(cr)).toEqual({
    account: "555555/2250",
    amount: "4 222,80",
    date: "07.04.2026",
    symbol: "00035",
    balance: { kind: "available", amount: "16 000,00", date: "08.04.2026", time: "00:01" },
  });
  expect(creditas(cr.replace("VS: 00035 - ", ""))).toMatchObject({
    amount: "4 222,80",
    symbol: undefined,
  });
  expect(creditas(cr.replace("Příchozí úhrada", "Blokace"))).toBeNull();
  expect(creditas(cr.replace("zvýšil", "snížil"))).toBeNull();
  expect(creditas(cr.replace("555555", "222222"))).toBeNull();
  expect(creditas(cr.replace("4 222,80", "6 222,80"))).toBeNull();
  expect(creditas(cr.replace("16 000,00", "18 000,00"))).toBeNull();
  expect(creditas(cr.replace("VS: 00035", "VS: 00035 - VS: 7"))).toBeNull();
});

it("keeps MONETA's account masked and distinguishes the available and booked balances", () => {
  expect(moneta(mo)).toEqual({
    account: "888***777/0600",
    amount: "4 222,80",
    date: "07.04.2026",
    symbol: "00035",
    balance: { kind: "available", amount: "16 000,00" },
  });
  expect(moneta(mo.replace("Přišly", "Odešly"))).toBeNull();
  expect(moneta(mo.replace(", VS: 00035", "").replaceAll(":\n", ": "))).toMatchObject({
    amount: "4 222,80",
    symbol: undefined,
  });
  expect(moneta(mo.replace("888***777", "1234/3030"))).toBeNull();
  expect(moneta(mo.replace("OKAMŽITÁ ÚHRADA", "BLOKACE"))).toBeNull();
  expect(moneta(mo.replace("ATELIÉR", "VS: 501"))).toBeNull();
  expect(moneta(mo.replace("4 222,80", "-4 222,80"))).toBeNull();
});

for (const [parse, text] of [
  [creditas, cr],
  [moneta, mo],
  [raiffeisen, rb],
  [unicredit, uc],
] as const) {
  it(`${parse.name} rejects quoted, combined and foreign notices`, () => {
    expect(parse(text + "\n" + text)).toBeNull();
    expect(parse("Původní zpráva\n" + text)).toBeNull();
    expect(parse(text.replaceAll(/CZK|Kč/g, "EUR"))).toBeNull();
    expect(parse(text + "\nVariabilní symbol: 345")).toBeNull();
  });
}

it("allows only fully identified recipients and definite incoming amounts for comparison", () => {
  const compare = (text: string) => noticeComparison(parseBankNotice(text, true)!);
  expect(compare(uc)).toBeNull();
  expect(compare(uc.replace("8,520.50", "+8,520.50"))).toEqual({
    account: "444444/2700",
    amountHalere: 852050,
    paidOn: "2026-04-07",
    variableSymbol: "00035",
  });
  expect(compare(mo)).toBeNull();
  expect(compare(mo.replace("888***777", "888123777"))?.account).toBe("888123777/0600");
  expect(compare(rb)).toEqual({
    account: "17-222222/5500",
    amountHalere: 422280,
    variableSymbol: "00035",
    paidOn: "2026-04-07",
  });
  expect(compare(cr)?.paidOn).toBe("2026-04-07");
  expect(parseBankNotice(cr, true)?.balance?.date).toBe("2026-04-08");
});
