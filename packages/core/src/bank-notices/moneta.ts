import type { NoticeFields } from "./fields.ts";

const crowns = /^(-?(?:\d{1,3}(?: \d{3}){1,4}|\d{1,15}),\d{2}) Kč$/;

export function moneta(text: string): NoticeFields | null {
  const lines = text.split("\n");
  let i = 0;
  if (lines[i] === "Dobrý den,") i++;
  if (/^zasíláme Vám nové upozornění\.[^:]{0,160}$/.test(lines[i])) i++;
  if (lines[i++] !== "Přišly peníze") return null;

  function take(label: string) {
    const line = lines[i];
    if (line === label + ":") {
      i += 2;
      return lines[i - 1] ?? "";
    }
    if (line?.startsWith(label + ": ")) {
      i++;
      return line.slice(label.length + 2);
    }
    return undefined;
  }

  const account = take("Účet")?.match(/^(\d{3}\*{3}\d{3}|(?:\d{1,6}-)?\d{2,10})(?:\/0600)?$/);
  const date = take("Datum");
  const amount = take("Částka")?.match(crowns)?.[1];
  if (!account || !date || !/^\d{1,2}\.\d{1,2}\.\d{4}$/.test(date)) return null;
  if (!amount || amount.startsWith("-") || !/[1-9]/.test(amount)) return null;

  // Only accept the bank's trailing symbol in a domestic transfer description.
  // DOM-AVIZO is not a verified bank transaction ID.
  const description = take("Popis")?.match(
    /^(?:OKAMŽITÁ|PŘÍCHOZÍ) ÚHRADA, DOM-AVIZO:\d+ [^:]+?(?:, VS: (\d{1,10}))?$/
  );
  if (!description || !take("Od")?.match(/^(?:\d{1,6}-)?\d{2,10}\/\d{4}$/)) return null;
  const available = take("Disponibilní zůstatek")?.match(crowns)?.[1];
  const booked = take("Účetní zůstatek");
  if (!available || (booked !== undefined && !crowns.test(booked)) || i !== lines.length)
    return null;
  return {
    account: account[1] + "/0600",
    amount,
    date,
    symbol: description[1],
    balance: { kind: "available", amount: available },
  };
}
