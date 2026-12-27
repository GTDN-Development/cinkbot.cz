import type { NoticeFields } from "./fields.ts";

export function unicredit(text: string): NoticeFields | null {
  const lines = text
    .replace(/^Dobrý den,\n/, "")
    .replace(/\nS pozdravem,\nVaše UniCredit Bank$/, "")
    .split("\n");
  if (lines.length !== 8) return null;
  const [header, value, payer, name, variable, specific, details, when] = lines;
  const account = header.match(
    /^na Vašem účtu č\. ((?:\d{1,6}-)?\d{2,10}) \(CZK\)(?: [^:]{1,140})? právě proběhla transakce s následujícími údaji:$/
  );
  // Czech wording, but US decimal and thousands separators.
  const amount = value.match(/^Částka: (\+?)((?:\d{1,3}(?:,\d{3}){1,4}|\d{1,15})\.\d{2}) CZK$/);
  if (!account || !amount || !/[1-9]/.test(amount[2])) return null;
  if (!/^Číslo účtu protistrany: (?:\d{1,6}-)?\d{2,10}\/\d{4}$/.test(payer)) return null;
  if (!/^Název účtu protistrany:(?: [^:]+)?$/.test(name)) return null;
  const symbol = variable.match(/^Variabilní symbol:(?: (\d{1,10}))?$/);
  if (!symbol || !/^Specifický symbol:(?: \d{1,10})?$/.test(specific)) return null;
  if (!/^Detaily transakce:(?: [^:]+)?$/.test(details)) return null;
  const date = when.match(/^Datum: (\d{1,2}\.\d{1,2}\.\d{4}) (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/);
  if (!date) return null;
  const result: NoticeFields = {
    account: account[1] + "/2700",
    amount: amount[2].replaceAll(",", "").replace(".", ","),
    date: date[1],
    symbol: symbol[1],
  };
  // An unsigned amount alone cannot establish the direction of a movement.
  if (amount[1] !== "+") result.uncertainDirection = true;
  return result;
}
