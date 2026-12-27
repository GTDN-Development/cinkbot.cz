import type { NoticeFields } from "./fields.ts";

// The account holder's name sometimes follows the bank code without a space.
const domestic = /^((?:\d{1,6}-)?\d{2,10}\/\d{4})(?:[^\d/:][^/:]{0,135})?$/;
const crowns = /^([+-])((?:\d{1,3}(?:\.\d{3}){1,4}|\d{1,15}),\d{2}) CZK$/;

export function raiffeisen(text: string): NoticeFields | null {
  const lines = text.split("\n");
  let i = 0;
  if (lines[i] === "Pohyb na účtě") i++;
  if (lines[i] === "Vážená klientko, vážený kliente,") i++;
  if (lines[i++] !== "na účtě byla provedena následující příchozí platba:") return null;

  // The text version uses either a new line or columns for a label and its value.
  function take(label: string) {
    const line = lines[i];
    if (line === label) {
      i += 2;
      return lines[i - 1] ?? "";
    }
    if (line?.startsWith(label + " ") || line?.startsWith(label + "\t")) {
      i++;
      return line.slice(label.length).trim();
    }
    return undefined;
  }

  const date = take("Datum a čas")?.match(
    /^(\d{1,2}\. ?\d{1,2}\. ?\d{4}) (?:[01]\d|2[0-3]):[0-5]\d$/
  );
  const account = take("Na účet")?.match(domestic)?.[1];
  const amount = take("Částka v měně účtu")?.match(crowns);
  if (!date || !account?.endsWith("/5500") || amount?.[1] !== "+" || !/[1-9]/.test(amount[2])) {
    return null;
  }
  const category = take("Kategorie pohybu");
  const type = take("Typ pohybu");
  if (category !== undefined && category !== "Platba") return null;
  if (type !== undefined && !/^Příchozí (?:okamžitá )?úhrada$/.test(type)) return null;
  if (!take("Z účtu")?.match(domestic)) return null;
  const symbol = take("Variabilní symbol");
  const ks = take("Konstantní symbol");
  const ss = take("Specifický symbol");
  if (symbol !== undefined && !/^\d{1,10}$/.test(symbol)) return null;
  if (ks !== undefined && !/^\d{1,4}$/.test(ks)) return null;
  if (ss !== undefined && !/^\d{1,10}$/.test(ss)) return null;

  for (const label of ["Zpráva pro příjemce", "Zpráva pro mne"]) {
    const note = take(label);
    if (
      note !== undefined &&
      (!note || /variabilní symbol|\bVS:|zůstatek|částka|na účet|platba:/i.test(note))
    )
      return null;
  }
  const after = take("Disponibilní zůstatek po pohybu");
  if (i !== lines.length) return null;
  const result: NoticeFields = {
    account,
    amount: amount[2].replaceAll(".", ""),
    date: date[1],
    symbol,
  };
  if (after !== undefined) {
    const balance = after.match(crowns);
    if (!balance) return null;
    result.balance = {
      kind: "available",
      amount: (balance[1] === "-" ? "-" : "") + balance[2].replaceAll(".", ""),
    };
  }
  return result;
}
