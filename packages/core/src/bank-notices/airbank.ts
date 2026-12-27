import { halere, type BalanceOnly, type NoticeFields } from "./fields.ts";

function sameAmount(line: string | undefined, amount: string) {
  const detail = line?.match(/^Částka: ([\d ,]+) CZK$/)?.[1];
  const value = halere(amount);
  return detail && value !== undefined && value > 0 && halere(detail) === value;
}

// Compare the domestic prefix and base number without padding. Keep the bank code intact.
function accountKey(account: string) {
  return account.replace(/^0+-/, "").replace(/(^|-)0+(?=\d)/g, "$1");
}

// A credit to the available balance can also be the release of a card hold.
// Accept only a booked transfer with matching direction and amounts in both sections.
export function airbank(
  text: string,
  ownAccounts: readonly string[] = []
): (NoticeFields & { ownTransfer: boolean }) | BalanceOnly | null {
  const lines = text.split("\n");
  if (lines[0] === "Dobrý den,") lines.shift();
  const first = lines.shift() ?? "";
  const daily = first.match(
    /^dostupný zůstatek ke dni (\d{1,2}\.\d{1,2}\.\d{4}) v (\d{1,2}:\d\d) na účtu s názvem .{1,120}, číslo ((?:\d{1,6}-)?\d{2,10}\/3030) je (-?[\d ,]+) CZK\.$/iu
  );
  if (daily) {
    if (!footer(lines)) return null;
    const [, date, time, account, amount] = daily;
    return { account, balance: { kind: "available", date, time, amount } };
  }
  const header = first.match(
    /^zůstatek na účtu .{1,120} číslo ((?:\d{1,6}-)?\d{2,10}\/3030) se (zvýšil|snížil) o částku ([\d ,]+) CZK\.(?: Dostupný zůstatek k (\d{1,2}\.\d{1,2}\.\d{4}) v (\d{1,2}:\d\d) je (-?[\d ,]+) CZK\.(?: Dostupný zůstatek včetně kontokorentu je -?[\d ,]+ CZK\.)?)?$/iu
  );
  if (!header) return null;
  const [, account, direction, amount, date, time, available] = header;
  const balance = available
    ? ({ kind: "available", date, time, amount: available } as const)
    : undefined;
  const credit = direction.toLowerCase() === "zvýšil";
  if (lines[0] === "Pro úplnost uvádíme detaily této úhrady:") lines.shift();
  // A pending card authorization can change available funds without settling anything.
  if (!credit && balance && lines[0]?.startsWith("Platba kartou (nezaúčtováno) v ")) {
    lines.shift();
    if (
      !sameAmount(lines.shift(), amount) ||
      !/^Karta: \d{6}\*{6}\d{4}$/.test(lines.shift() ?? "") ||
      !/^Datum provedení: \d{1,2}\.\d{1,2}\.\d{4}$/.test(lines.shift() ?? "") ||
      !/^Kód transakce: \d{12}$/.test(lines.shift() ?? "") ||
      !footer(lines)
    )
      return null;
    return { account, balance };
  }
  const transfer = lines
    .shift()
    ?.match(
      /^(Příchozí úhrada z účtu|Odchozí úhrada na účet)(?: .{1,180})? číslo ((?:\d{1,6}-)?\d{1,10}\/\d{4})$/
    );
  if (!transfer || transfer[1].startsWith("Příchozí") !== credit) return null;
  if (!sameAmount(lines.shift(), amount)) return null;
  const booked = lines.shift()?.match(/^Datum zaúčtování: (\d{1,2}\.\d{1,2}\.\d{4})$/)?.[1];
  if (!booked) return null;
  const symbol = lines[0]?.match(/^Variabilní symbol: (\d{1,10})$/)?.[1];
  if (symbol) lines.shift();
  if (/^Konstantní symbol: \d{1,4}$/.test(lines[0])) lines.shift();
  if (/^Specifický symbol: \d{1,10}$/.test(lines[0])) lines.shift();
  if (lines[0]?.startsWith(credit ? "Zpráva pro příjemce: " : "Zpráva pro plátce: ")) lines.shift();
  const reference = lines.shift()?.match(/^Kód transakce: (\d{12})$/)?.[1];
  if (!reference || !footer(lines)) return null;
  if (!credit) return balance ? { account, balance } : null;
  const payer = accountKey(transfer[2]);
  const ownTransfer = ownAccounts.some((registered) => accountKey(registered) === payer);
  return { account, amount, date: booked, symbol, reference, balance, ownTransfer };
}

function footer(lines: string[]) {
  // Do not accept another notice or a second set of fields after the transaction code.
  const parts = [
    /^Nechceme, aby Vás naše upozornění /,
    /^Pokud Vás zajímá cokoliv k našim službám,/,
    /^Přejeme Vám pěkný den\.$/,
    /^Vaše Air Bank$/,
    /^Air Bank a\.s\. \//,
    /^\d{3}\/\d{2}\/\d{2}$/,
  ];
  for (const part of parts) if (part.test(lines[0])) lines.shift();
  return lines.length === 0;
}
