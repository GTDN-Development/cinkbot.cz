import { noticeComparison, parseBankNotice } from "../src/bank-notices.ts";
import { expect, it } from "vitest";
import { csob } from "../src/bank-notices/csob.ts";
import { kb } from "../src/bank-notices/kb.ts";
import { sporitelna } from "../src/bank-notices/sporitelna.ts";

// Synthetic text after MIME decoding, one field per row or label/value pair.
const mojeInfo = `Dobrý den,
dne 09.04.2026 byla na účtu 123450 zaúčtována transakce typu: Příchozí úhrada okamžitá.
Parametry platby
Účet
123450/0300
Účet protistrany
234560/0100
Název protistrany
Modelová dílna
Datum účtování
09.04.2026
Částka
+4 321,05 CZK
Variabilní symbol
00321
Konstantní symbol
0308
Zpráva pro příjemce
Děkujeme za kurz
Zůstatek na účtu po zaúčtování transakce: -200,35 CZK.
Přejeme příjemný den.
Vaše ČSOB`;

const ceb = `Vážený kliente,
Dne 1.5.2026 byla na účtu 234567 zaúčtovaná transakce typu: Došlá platba.
Název smlouvy: Zkušební
Číslo smlouvy: 400
Majitel smlouvy: Ukázková továrna
Účet: 234567, CZK, Model
Částka: +50,50 CZK
Účet protistrany: 987650/0800
Název protistrany: Dílna
Číslo transakce ČSOB: 9192001
Zpráva příjemci: kurz
Zůstatek na účtu po zaúčtování transakce: +5 005,00 CZK.`;

const george = `Dobrý den,
na účet Běžný 19-456789/0800 právě dorazila platba ve výši 750,30 Kč.
Na účtu je nově k dispozici 2 000,00 Kč (včetně kontokorentu 1 000,00 Kč).
Vaše Česká spořitelna
Informace o transakci
Datum a čas platby: 2. 6. 2026 10:34
Směr platby: příchozí
Číslo účtu: 19-456789/0800
Číslo účtu protistrany: 54321/0300
Částka v měně transakce: 750,30 Kč
Částka v měně účtu: 750,30 Kč
Variabilní symbol: 405
Zpráva pro příjemce: Fotky`;

const kbPlus = `Přijali jsme platbu 1 111,10 Kč na Váš účet
Splatnost: 3. 4. 2026
Z účtu
22222/0800
Na účet
33333/0100
Zpráva pro příjemce
Variabilní symbol
003
Konstantní symbol
Specifický symbol`;

const mojeBanka = `Příchozí platba
Částka a měna
40,28 CZK
Číslo vašeho účtu
19-45678/0100
Číslo protiúčtu
12345/0300
Jméno protiúčtu
Zkušební dílna
Datum splatnosti
20.04.2026
Stav platby
Zaúčtováno
Variabilní symbol
Konstantní symbol
0308
Specifický symbol`;

it("ČSOB checks both copies of the account and date, separating the booked balance", () => {
  expect(csob(mojeInfo)).toEqual({
    account: "123450/0300",
    date: "09.04.2026",
    amount: "4 321,05",
    symbol: "00321",
    balance: { amount: "-200,35", kind: "booked" },
  });
  expect(csob(mojeInfo.replace("123450/0300", "234560/0300"))).toBeNull();
  expect(csob(mojeInfo.replace("09.04.", "10.04."))).toBeNull();
  expect(csob(mojeInfo.replace("Příchozí", "Odchozí"))).toBeNull();
  expect(csob(mojeInfo.replace("+4 321", "-4 321"))).toBeNull();
  expect(csob(mojeInfo.replace("Děkujeme za kurz", "Částka\n+60,00 CZK"))).toBeNull();
});

it("ČSOB CEB keeps a bank reference separate from the optional symbol and payer text", () => {
  expect(csob(ceb)).toEqual({
    account: "234567/0300",
    amount: "50,50",
    date: "1.5.2026",
    reference: "9192001",
    balance: { amount: "5 005,00", kind: "booked" },
  });
  expect(csob(ceb.replace("Číslo transakce ČSOB", "Reference plátce"))).toBeNull();
  expect(csob(ceb.replace("kurz", "kurz\nVariabilní symbol: 44"))).toBeNull();
  expect(csob(ceb.replace("kurz", "kurz Variabilní symbol: 44"))).toBeNull();
  expect(csob(ceb.replace("234567, CZK", "234567, EUR"))).toBeNull();
  expect(csob(ceb.replace("50,50", "0,00"))).toBeNull();
});

it("George cross-checks both amounts and does not infer a balance date from the payment", () => {
  expect(sporitelna(george)).toEqual({
    account: "19-456789/0800",
    amount: "750,30",
    date: "2. 6. 2026",
    symbol: "405",
    balance: { amount: "2 000,00", kind: "available" },
  });
  expect(sporitelna(george.replace("příchozí", "odchozí"))).toBeNull();
  expect(sporitelna(george.replace("transakce: 750,30 Kč", "transakce: 20,00 EUR"))).toBeNull();
  expect(sporitelna(george.replace("účtu: 750,30", "účtu: 750,33"))).toBeNull();
  expect(sporitelna(george.replace("19-456789", "456789"))).toBeNull();
  expect(sporitelna(george.replace("Fotky", "Variabilní symbol: 99"))).toBeNull();
  expect(sporitelna(george.replace("Fotky", "Fotky VS: 99"))).toBeNull();
});

it("George accepts directional labels, leaving absent dates and zero symbols unset", () => {
  const undated = `na účet 44000/0800 přišla platba ve výši 80,00 Kč .
Informace o transakci
Směr platby: příchozí
Z účtu: 55222/0100
Na účet: 44000/0800
Variabilní symbol: 0000000000`;
  expect(sporitelna(undated)).toEqual({ account: "44000/0800", amount: "80,00" });
  expect(sporitelna(undated.replace("Na účet: 44000", "Na účet: 55222"))).toBeNull();
  expect(sporitelna(undated.replace("Směr platby: příchozí\n", ""))).toBeNull();
});

it("KB+ reads the destination only, never using the due date or a symbol in a message", () => {
  expect(kb(kbPlus)).toEqual({ account: "33333/0100", amount: "1 111,10", symbol: "003" });
  expect(kb(kbPlus.replace("příjemce", "příjemce\nVariabilní symbol: 44"))).toBeNull();
  expect(kb(kbPlus.replace("příjemce", "příjemce\nZůstatek: 500,00 Kč"))).toBeNull();
  expect(kb(kbPlus.replace("/0100", "/2010"))).toBeNull();
  expect(kb(kbPlus.replace("Kč", "EUR"))).toBeNull();
});

it("MojeBanka requires a booked incoming payment and leaves blank symbols unset", () => {
  expect(kb(mojeBanka)).toEqual({ account: "19-45678/0100", amount: "40,28" });
  for (const state of ["Zamítnuto", "Zpracovává se", "Nezaúčtováno"]) {
    expect(kb(mojeBanka.replace("Zaúčtováno", state))).toBeNull();
  }
  expect(kb(mojeBanka.replace("Příchozí", "Odchozí"))).toBeNull();
  expect(kb(mojeBanka.replace("40,28", "0,00"))).toBeNull();
});

it("rejects quotes, balance-only notices, missing amounts and concatenated messages", () => {
  for (const [parse, text] of [
    [csob, mojeInfo],
    [csob, ceb],
    [sporitelna, george],
    [kb, kbPlus],
    [kb, mojeBanka],
  ] as const) {
    expect(parse("Přeposílám:\n" + text)).toBeNull();
    expect(parse("Zůstatek na účtu po zaúčtování transakce: +7 500,00 CZK.")).toBeNull();
    expect(parse(text.replace(/[\d ]+,\d{2} (?:CZK|Kč)/, ""))).toBeNull();
    expect(parse(text + "\n" + text)).toBeNull();
  }
});

it("keeps the type of balance and does not infer a receipt date from a due date", () => {
  expect(parseBankNotice(mojeInfo, true)?.balance).toMatchObject({
    kind: "booked",
    amountHalere: -20035,
  });
  expect(noticeComparison(parseBankNotice(george)!)).toEqual({
    account: "19-456789/0800",
    paidOn: "2026-06-02",
    amountHalere: 75030,
    variableSymbol: "405",
  });
  expect(parseBankNotice(ceb)?.transfer?.reference).toBe("9192001");
  expect(noticeComparison(parseBankNotice(kbPlus)!)).toBeNull();
});
