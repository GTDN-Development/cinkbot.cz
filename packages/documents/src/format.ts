const crowns = new Intl.NumberFormat("cs-CZ");
const day = new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague" });

export function date(value: string) {
  return value ? day.format(new Date(value)) : "—";
}

// Split before formatting to preserve the last haléř even at the safe integer limit.
export function money(halere: number) {
  const sign = halere < 0 ? "-" : "";
  const digits = String(Math.abs(halere)).padStart(3, "0");
  return sign + crowns.format(Number(digits.slice(0, -2))) + "," + digits.slice(-2) + "\u00a0Kč";
}

export function legacyMoney(halere: number) {
  return money(halere).replace(",00\u00a0", "\u00a0");
}
