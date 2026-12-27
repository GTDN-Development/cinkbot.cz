import type { BalanceOnly, NoticeFields } from "./fields.ts";

// The Czech detailed template has a local account number without a bank code.
// Fields after the counterparty's note cannot supply a missing symbol or ID.
export function fio(text: string): NoticeFields | BalanceOnly | null {
  const lines = text.split("\n");
  if (lines[0] === "Dobrý den,") lines.shift();
  const header = lines
    .shift()
    ?.match(
      /^zůstatek účtu ((?:\d{1,6}-)?\d{2,10}) se (\d{1,2}\.\d{1,2}\.\d{4}) v (?:[01]?\d|2[0-3]):[0-5]\d (zvýšil|snížil) o ([\d ,]+) CZK\.$/iu
    );
  if (!header || lines.shift() !== "Další parametry") return null;
  const [, number, date, direction, amount] = header;
  const account = number + "/2010";
  const credit = direction.toLowerCase() === "zvýšil";
  const type = lines.shift() ?? "";
  if (
    credit
      ? !/^Typ pohybu: (?:Okamžitá příchozí platba|Bezhotovostní příjem|Příjem převodem uvnitř banky)$/.test(
          type
        )
      : !/^Typ pohybu: (?:Bezhotovostní platba|Odchozí platba)$/.test(type)
  )
    return null;
  if (!/^Protistrana: (?:\d{1,6}-)?\d{1,10}\/\d{4}(?: \(.+\))?$/.test(lines.shift() ?? ""))
    return null;
  const reference = lines.shift()?.match(/^ID pokynu: (\d{1,30})$/)?.[1];
  if (!reference) return null;
  let symbol: string | undefined;
  const seen = new Set<string>();
  while (lines.length) {
    const field = lines[0].match(/^(Variabilní|Konstantní|Specifický) symbol: (\d{1,10})$/);
    if (!field) break;
    if (seen.has(field[1])) return null;
    seen.add(field[1]);
    if (field[1] === "Variabilní" && field[2] !== "0") symbol = field[2];
    lines.shift();
  }
  if (lines[0]?.startsWith("Uživatelský symbol: ")) lines.shift();
  if (lines[0]?.startsWith("Zpráva pro příjemce: ")) lines.shift();
  const current = lines[0]?.match(/^Aktuální zůstatek: (-?[\d ,]+) CZK$/)?.[1];
  if (current) lines.shift();
  if (lines[0]?.startsWith("Pokud si již nepřejete dostávat tyto informace,")) lines.shift();
  if (lines[0] === "Fio banka") lines.shift();
  if (lines.length) return null;
  const balance = current ? ({ kind: "current", amount: current } as const) : undefined;
  if (!credit) return balance ? { account, balance } : null;
  return { account, amount, date, symbol, reference, balance };
}
