import type { NoticeFields } from "./fields.ts";

// Moje info uses separate label/value rows, CEB Info prints them inline.
// Consume one domestic movement in order. Never scan the payer's message for fields.
export function csob(text: string): NoticeFields | null {
  const rows = text.split("\n");
  if (rows[0] === "Dobrý den," || rows[0] === "Vážený kliente,") rows.shift();
  if (
    rows[0] === "toto je automaticky generovaný e-mail ze služby ČSOB CEB, neodpovídejte na něj."
  ) {
    rows.shift();
  }
  const header = rows
    .shift()
    ?.match(
      /^dne (\d{1,2}\.\d{1,2}\.\d{4}) byla na účtu ((?:\d{1,6}-)?\d{2,10})(?:\/0300)? zaúčtov(?:ána|aná) transakce typu: (?:Příchozí úhrada(?: okamžitá)?|Došlá platba)\.$/iu
    );
  if (!header) return null;
  const [, date, number] = header;
  const table = rows[0] === "Parametry platby";
  function field(key: string) {
    if (table) {
      if (rows[0] !== key) return;
      rows.shift();
      return rows.shift() ?? "";
    }
    if (rows[0]?.startsWith(key + ": ")) return rows.shift()!.slice(key.length + 2);
  }

  if (table) {
    rows.shift();
    if (field("Účet") !== number + "/0300") return null;
  } else {
    field("Název smlouvy");
    field("Číslo smlouvy");
    field("Majitel smlouvy");
    const own = field("Účet")?.match(/^([\d-]+)(?:\/0300)?, CZK(?:, .+)?$/);
    if (own?.[1] !== number) return null;
  }
  const inlineAmount = !table ? field("Částka") : undefined;
  if (!/^(?:\d{1,6}-)?\d{2,10}\/\d{4}$/.test(field("Účet protistrany") ?? "")) return null;
  field("Název protistrany");
  if (table && field("Datum účtování") !== date) return null;
  const amount = (table ? field("Částka") : inlineAmount)?.match(
    /^\+((?:\d{1,3}(?: \d{3})+|\d+),\d{2}) CZK$/
  )?.[1];
  if (!amount || !/[1-9]/.test(amount)) return null;
  const symbol = field("Variabilní symbol");
  const constant = field("Konstantní symbol");
  const specific = field("Specifický symbol");
  if (symbol !== undefined && !/^\d{1,10}$/.test(symbol)) return null;
  if (constant !== undefined && !/^\d{1,4}$/.test(constant)) return null;
  if (specific !== undefined && !/^\d{1,10}$/.test(specific)) return null;
  const reference = table ? undefined : field("Číslo transakce ČSOB");
  if (reference !== undefined && !/^\d{1,40}$/.test(reference)) return null;

  const message = table
    ? field("Zpráva pro příjemce")
    : (field("Zpráva příjemci") ?? field("Účel platby"));
  if (
    message !== undefined &&
    (!message ||
      /variabilní symbol|\bVS:|částka|účet:|zůstatek|číslo transakce|byla na účtu/iu.test(message))
  )
    return null;
  const balance = rows
    .shift()
    ?.match(
      /^Zůstatek na účtu po zaúčtování transakce: ([+-](?:\d{1,3}(?: \d{3})+|\d+),\d{2}) CZK\.$/
    );
  if (!balance) return null;
  if (
    rows.length &&
    !/^(?:Přejeme příjemný den\.|S přáním krásného dne)\nVaše ČSOB(?:\nČeskoslovenská obchodní banka, a\.s\.\nRadlická [\d/]+\n\d{3} \d{2} Praha \d+)?$/.test(
      rows.join("\n")
    )
  )
    return null;

  return {
    account: number + "/0300",
    amount,
    date,
    symbol,
    reference,
    balance: { kind: "booked", amount: balance[1].replace(/^\+/, "") },
  };
}
