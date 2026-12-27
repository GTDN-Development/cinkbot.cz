// Bank adapters extract fields from a known Czech text layout. No adapter
// authenticates mail or decides whether the result may change an invoice.
export type BalanceFields = {
  amount: string;
  kind: "available" | "current" | "booked";
  date?: string;
  time?: string;
};

export type NoticeFields = {
  account: string;
  amount: string;
  date?: string;
  symbol?: string;
  reference?: string;
  balance?: BalanceFields;
  uncertainDirection?: boolean;
};

export type BalanceOnly = { account: string; balance: BalanceFields };

export function halere(value: string) {
  if (!/^-?(?:\d{1,14}|\d{1,3}(?: \d{3}){1,4})(?:,\d{1,2})?$/.test(value)) return;
  const [whole, fraction = ""] = value.replaceAll(" ", "").split(",");
  const amount = Number(whole + fraction.padEnd(2, "0"));
  if (Number.isSafeInteger(amount)) return amount;
}
