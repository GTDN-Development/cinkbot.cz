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

function lineNet({ quantity, priceHalere }: DraftAmountInput) {
  if (!Number.isSafeInteger(priceHalere) || priceHalere < 0 || priceHalere > 99_999_999_999_999) {
    throw new RangeError("Expected a nonnegative catalog price in whole haléře.");
  }
  const parts = typeof quantity === "string" && /^(\d+)(?:[.,](\d{1,3}))?$/.exec(quantity.trim());
  if (!parts) throw new RangeError("Expected a quantity with up to three decimal places.");
  const thousandths = (parts[1] + (parts[2] ?? "").padEnd(3, "0")).replace(/^0+/, "");
  if (!thousandths) throw new RangeError("Quantity must be positive.");
  if (priceHalere === 0) return 0n;

  // Above 16 whole digits even a one-haléř unit price exceeds the safe integer range.
  if (thousandths.length > 19) throw new RangeError("Draft total exceeds the safe integer range.");
  return (BigInt(thousandths) * BigInt(priceHalere) + 500n) / 1000n;
}

/**
 * Draft assumption: unit prices exclude VAT. Round the net amount half up to one
 * haléř per line, then round VAT half up on that line's rounded net amount.
 * The caller supplies the percentage. Only JSON-safe integers leave this module.
 */
export function calculateDraftTotals(lines: readonly DraftAmountInput[]): DraftTotals {
  let net = 0n;
  let vat = 0n;
  for (const line of lines) {
    const { vatRate } = line;
    if (!Number.isInteger(vatRate) || vatRate < 0 || vatRate > 100) {
      throw new RangeError("VAT must be a whole percentage from 0 to 100.");
    }
    const amount = lineNet(line);
    net += amount;
    vat += (amount * BigInt(vatRate) + 50n) / 100n;
    if (net + vat > maxTotal) throw new RangeError("Draft total exceeds the safe integer range.");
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
