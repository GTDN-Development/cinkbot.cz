import { priceText } from "../directory/price.ts";

const crowns = new Intl.NumberFormat("cs-CZ");
const pragueDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague" });
const day = new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague" });

export function money(halere: number) {
  // Format the two parts separately so a large total cannot lose a haléř.
  const [whole, fraction] = priceText(Math.abs(halere)).split(",");
  return (
    (halere < 0 ? "-" : "") +
    crowns.format(Number(whole)) +
    (fraction ? "," + fraction : "") +
    "\u00a0Kč"
  );
}

// Allow very large totals to wrap at a group of thousands, keeping the currency with the last group.
export function wrapAmount(value: string) {
  return value.replace(/\u00a0(?=\d)/g, " ");
}

export function date(value: string) {
  return value ? day.format(new Date(value)) : "—";
}

export function today() {
  return pragueDate.format(new Date());
}
