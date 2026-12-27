import type { NoticeFields } from "./fields.ts";

// George repeats the recipient in the first sentence and in the transaction detail.
export function sporitelna(text: string): NoticeFields | null {
  const rows = text.split("\n");
  if (/^Dobrý den,(?: [^:]+,)?$/.test(rows[0])) rows.shift();
  const header = rows
    .shift()
    ?.match(
      /^na účet (?:[^/:]{1,100} )?((?:\d{1,6}-)?\d{2,10}\/0800) (?:právě )?(?:dorazila|přišla) platba ve výši ((?:\d{1,3}(?: \d{3})+|\d+),\d{2}) Kč ?\.$/iu
    );
  if (!header || !/[1-9]/.test(header[2])) return null;
  const [, account, amount] = header;
  const available = rows[0]?.match(
    /^Na účtu je nově k dispozici (-?(?:\d{1,3}(?: \d{3})+|\d+),\d{2}) Kč(?: \(včetně kontokorentu [\d ]+,\d{2} Kč\))? ?\.$/
  );
  if (
    available ||
    /^Na účtu je nově k dispozici [x ]+,xx Kč(?: \(včetně kontokorentu [x ]+,xx Kč\))?\.$/.test(
      rows[0]
    )
  )
    rows.shift();
  if (rows[0] === "Vaše Česká spořitelna") rows.shift();
  if (rows.shift() !== "Informace o transakci") return null;

  function field(key: string) {
    if (rows[0]?.startsWith(key + ": ")) return rows.shift()!.slice(key.length + 2);
  }
  const timestamp = field("Datum a čas platby");
  const date = timestamp?.match(/^(\d{1,2}\. ?\d{1,2}\. ?\d{4}) (?:[01]?\d|2[0-3]):[0-5]\d$/)?.[1];
  if (timestamp && !date) return null;
  if (field("Směr platby") !== "příchozí") return null;
  const own = field("Číslo účtu");
  const from = own ? field("Číslo účtu protistrany") : field("Z účtu");
  if (!from || !/^(?:\d{1,6}-)?\d{2,10}\/\d{4}$/.test(from)) return null;
  field("Název protiúčtu") ?? field("Název protistrany");
  if ((own ?? field("Na účet")) !== account) return null;
  const original = field("Částka v měně transakce");
  const credited = field("Částka v měně účtu");
  if ([original, credited].some((value) => value !== undefined && value !== amount + " Kč"))
    return null;

  const symbol = field("Variabilní symbol");
  const constant = field("Konstantní symbol");
  const specific = field("Specifický symbol");
  if (symbol !== undefined && !/^\d{1,10}$/.test(symbol)) return null;
  if (constant !== undefined && !/^\d{1,4}$/.test(constant)) return null;
  if (specific !== undefined && !/^\d{1,10}$/.test(specific)) return null;
  const message = field("Zpráva pro příjemce");
  if (
    message &&
    /variabilní symbol|\bVS:|částka|směr platby|na účet:|číslo účtu|zůstatek|datum a čas/iu.test(
      message
    )
  )
    return null;
  if (
    rows[0] === "Jsme tu pro Vás" ||
    rows[0] === "Bezpečí Vašich peněz je pro nás na prvním místě."
  )
    rows.shift();
  if (rows.length) return null;

  return {
    account,
    amount,
    date,
    // George prints zeros for an empty symbol.
    symbol: symbol && !/^0+$/.test(symbol) ? symbol : undefined,
    balance: available ? { kind: "available", amount: available[1] } : undefined,
  };
}
