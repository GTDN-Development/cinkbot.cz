import type { NoticeFields } from "./fields.ts";

const crowns = /^(?:\d{1,3}(?: \d{3}){1,4}|\d{1,15}),\d{2}$/;

export function creditas(text: string): NoticeFields | null {
  const lines = text
    .replace(/^Hezký den,\n/, "")
    .replace(
      /\n(?:Pokud se chcete na cokoli zeptat, napište na e-mail [\w.-]+@creditas\.cz\.?\n)?Vaše Banka CREDITAS$/,
      ""
    )
    .split("\n");
  if (lines[1] !== "Detail platby:" || !lines[2]?.startsWith("- ")) return null;
  const summary = lines[0].match(
    /^zůstatek na účtu ((?:\d{1,6}-)?\d{2,10}\/2250) se zvýšil o částku ([\d ,]+) CZK \(Příchozí úhrada\)\. Disponibilní zůstatek (\d{1,2}\.\d{1,2}\.\d{4}) ((?:[01]\d|2[0-3]):[0-5]\d) je (-?[\d ,]+) CZK\.$/
  );
  if (!summary) return null;
  const [, account, amount, balanceDate, time, available] = summary;
  if (!crowns.test(amount) || !/[1-9]/.test(amount) || !crowns.test(available.replace(/^-/, ""))) {
    return null;
  }

  // Several fields can share a line. Require the detail to repeat the summary
  // exactly, including the account, amount and available balance.
  const fields = lines
    .slice(2)
    .join("\n")
    .slice(2)
    .split(/(?: |\n)- /);
  if (fields[0] !== "změna na účtu: " + account) return null;
  if (!/^účet protistrany: (?:\d{1,6}-)?\d{2,10}$/.test(fields[1])) return null;
  if (!/^banka protistrany: \d{4}$/.test(fields[2])) return null;
  const date = fields[3]?.match(/^datum: (\d{1,2}\.\d{1,2}\.\d{4}) (?:[01]\d|2[0-3]):[0-5]\d$/);
  if (!date || fields[4] !== "částka: " + amount + " CZK") return null;
  let i = 5;
  const symbol = fields[i]?.match(/^VS: (\d{1,10})$/)?.[1];
  if (symbol) i++;
  if (/^KS: \d{1,4}$/.test(fields[i])) i++;
  if (/^SS: \d{1,10}$/.test(fields[i])) i++;
  if (i !== fields.length - 1 || fields[i] !== "disponibilní zůstatek: " + available + " CZK") {
    return null;
  }
  return {
    account,
    amount,
    date: date[1],
    symbol,
    balance: { kind: "available", amount: available, date: balanceDate, time },
  };
}
