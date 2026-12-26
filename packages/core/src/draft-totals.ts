export type DraftAmountInput = {
  quantity: string;
  priceHalere: number;
  vatRate: number;
};

export type DraftTotals = {
  netHalere: number;
  vatHalere: number;
  grossHalere: number;
};

const maxTotal = BigInt(Number.MAX_SAFE_INTEGER);
export const maxUnitPriceHalere = 99_999_999_999_999;

function absoluteLineNet({ quantity, priceHalere }: DraftAmountInput) {
  if (!Number.isSafeInteger(priceHalere) || Math.abs(priceHalere) > maxUnitPriceHalere) {
    throw new RangeError("Expected a unit price in whole haléře.");
  }
  const parts = typeof quantity === "string" && /^(\d+)(?:[.,](\d{1,3}))?$/.exec(quantity.trim());
  if (!parts) throw new RangeError("Expected a quantity with up to three decimal places.");
  const thousandths = (parts[1] + (parts[2] ?? "").padEnd(3, "0")).replace(/^0+/, "");
  if (!thousandths) throw new RangeError("Quantity must be positive.");
  if (priceHalere === 0) return 0n;

  // Above 16 whole digits even a one-haléř unit price exceeds the safe integer range.
  if (thousandths.length > 19) throw new RangeError("Draft total exceeds the safe integer range.");
  return (BigInt(thousandths) * BigInt(Math.abs(priceHalere)) + 500n) / 1000n;
}

/**
 * Round magnitudes half up per line, net first and then VAT on the rounded net.
 * Apply the sign afterwards so a discount exactly cancels the equivalent sale.
 */
export function calculateDraftTotals(lines: readonly DraftAmountInput[]): DraftTotals {
  let net = 0n;
  let vat = 0n;
  let charges = 0n;
  let discounts = 0n;
  for (const line of lines) {
    const { vatRate } = line;
    if (!Number.isInteger(vatRate) || vatRate < 0 || vatRate > 100) {
      throw new RangeError("VAT must be a whole percentage from 0 to 100.");
    }
    const amount = absoluteLineNet(line);
    const tax = (amount * BigInt(vatRate) + 50n) / 100n;
    const sign = line.priceHalere < 0 ? -1n : 1n;
    net += sign * amount;
    vat += sign * tax;
    // Both sides must fit independently, so every line and VAT group remains safe
    // regardless of row ordering or cancellation in the final invoice total.
    if (sign < 0n) discounts += amount + tax;
    else charges += amount + tax;
    if (charges > maxTotal || discounts > maxTotal)
      throw new RangeError("Draft total exceeds the safe integer range.");
  }
  return { netHalere: Number(net), vatHalere: Number(vat), grossHalere: Number(net + vat) };
}

export function calculateLineTotals(line: DraftAmountInput): DraftTotals {
  return calculateDraftTotals([line]);
}

export function totalsByVatRate(lines: readonly DraftAmountInput[]) {
  const groups = new Map<number, DraftAmountInput[]>();
  for (const line of lines) {
    const group = groups.get(line.vatRate);
    if (group) group.push(line);
    else groups.set(line.vatRate, [line]);
  }
  return [...groups]
    .sort(([a], [b]) => a - b)
    .map(([rate, group]) => ({ rate, ...calculateDraftTotals(group) }));
}
