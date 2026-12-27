import type { NoticeFields } from "./fields.ts";

const domestic = /^(?:\d{1,6}-)?\d{2,10}\/\d{4}$/;
const due = /^\d{1,2}\. ?\d{1,2}\. ?\d{4}$/;

// Read a single Czech block. Empty symbol fields keep their labels in both layouts.
export function kb(text: string): NoticeFields | null {
  const rows = text.split("\n");
  let i = 0;
  const header = rows[i++];
  const plus = header.match(
    /^Přijali jsme platbu ((?:\d{1,3}(?: \d{3}){1,4}|\d{1,15}),\d{2}) Kč na Váš účet$/
  );
  let account: string;
  let amount: string | undefined;
  if (plus) {
    amount = plus[1];
    const when = rows[i++]?.match(/^Splatnost:(?: (.+))?$/);
    if (!when || !due.test(when[1] ?? rows[i++])) return null;
    if (rows[i++] !== "Z účtu" || !domestic.test(rows[i++])) return null;
    if (rows[i++] !== "Na účet") return null;
    account = rows[i++];
    if (rows[i++] !== "Zpráva pro příjemce") return null;
    if (rows[i] !== "Variabilní symbol" && !plainMessage(rows[i++])) return null;
  } else {
    if (header !== "Příchozí platba" || rows[i++] !== "Částka a měna") return null;
    amount = rows[i++]?.match(/^((?:\d{1,3}(?: \d{3}){1,4}|\d{1,15}),\d{2}) CZK$/)?.[1];
    if (rows[i++] !== "Číslo vašeho účtu") return null;
    account = rows[i++];
    if (rows[i++] !== "Číslo protiúčtu" || !domestic.test(rows[i++])) return null;
    if (rows[i] === "Jméno protiúčtu") {
      i++;
      if (!plainMessage(rows[i++])) return null;
    }
    if (rows[i++] !== "Datum splatnosti" || !due.test(rows[i++])) return null;
    if (rows[i++] !== "Stav platby" || rows[i++] !== "Zaúčtováno") return null;
  }
  if (!domestic.test(account) || !account.endsWith("/0100") || !amount || !/[1-9]/.test(amount))
    return null;
  if (rows[i++] !== "Variabilní symbol") return null;
  const symbol = /^\d{1,10}$/.test(rows[i]) ? rows[i++] : undefined;
  if (rows[i++] !== "Konstantní symbol") return null;
  if (/^\d{1,4}$/.test(rows[i])) i++;
  if (rows[i++] !== "Specifický symbol") return null;
  if (/^\d{1,10}$/.test(rows[i])) i++;
  if (!plus && rows[i] === "Zpráva pro příjemce") {
    i++;
    if (i < rows.length && !plainMessage(rows[i++])) return null;
  }
  if (plus && rows[i] === "Chcete s něčím poradit?") i++;
  if (i !== rows.length) return null;
  // Both Splatnost and Datum splatnosti are due dates, never dates of receipt.
  return { account, amount, symbol };
}

function plainMessage(line: string | undefined) {
  return line && !/symbol|\bVS:|platba:|částka|účet:|stav platby|splatnost|zůstatek/i.test(line);
}
