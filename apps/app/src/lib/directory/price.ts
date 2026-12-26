// Build the integer from decimal digits. Multiplying a fractional CZK value by 100
// can change the last haléř when the browser represents the price as a float.
export function parsePrice(text: string) {
  const parsed = /^(\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[,.](\d{1,2}))?$/.exec(text.trim());
  if (!parsed) return null;
  const [, whole, fraction = ""] = parsed;
  const amount = Number(whole.replace(/\s/g, "") + fraction.padEnd(2, "0"));
  return Number.isSafeInteger(amount) ? amount : null;
}

export function priceText(halere: number): string {
  if (halere < 0) return "-" + priceText(-halere);
  const digits = String(halere).padStart(3, "0");
  const whole = digits.slice(0, -2);
  const fraction = digits.slice(-2);
  return fraction === "00" ? whole : whole + "," + fraction;
}

const crowns = new Intl.NumberFormat("cs-CZ", {
  style: "currency",
  currency: "CZK",
  minimumFractionDigits: 0,
});
const halere = new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK" });
export const formatPrice = (n: number) =>
  n === 0 ? "zdarma" : (n % 100 ? halere : crowns).format(n / 100);
