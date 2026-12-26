import { expect, it } from "vitest";
import { totalsByVatRate, calculateDraftTotals, calculateLineTotals } from "../src/draft-totals.ts";

const one = { quantity: "1", priceHalere: 1, vatRate: 0 };
const zero = { netHalere: 0, vatHalere: 0, grossHalere: 0 };

it("totals 18 people at CZK 700 and permits free items and empty drafts", () => {
  const lines = [
    { quantity: "18", priceHalere: 70_000, vatRate: 0 },
    { quantity: "18", priceHalere: 0, vatRate: 17 },
  ];
  expect(calculateDraftTotals(lines)).toEqual({
    ...zero,
    netHalere: 1_260_000,
    grossHalere: 1_260_000,
  });
  expect(calculateDraftTotals([])).toEqual(zero);
});

it("rounds each line net first, then its VAT, before adding across rates", () => {
  const half = { quantity: "0,125", priceHalere: 4, vatRate: 50 };
  const other = { quantity: "1.005", priceHalere: 100, vatRate: 25 };
  expect(calculateLineTotals(half)).toEqual({ netHalere: 1, vatHalere: 1, grossHalere: 2 });
  expect(calculateLineTotals({ ...one, quantity: "0.499" })).toEqual(zero);
  expect(totalsByVatRate([half, other, half])).toEqual([
    { rate: 25, netHalere: 101, vatHalere: 25, grossHalere: 126 },
    { rate: 50, netHalere: 2, vatHalere: 2, grossHalere: 4 },
  ]);
  expect(calculateDraftTotals([half, half, other])).toEqual({
    netHalere: 103,
    vatHalere: 27,
    grossHalere: 130,
  });
});

it("keeps large quantities exact and rejects line or draft totals beyond safe JSON integers", () => {
  const large = { ...one, quantity: "9007199254740990.5" };
  const maximum = Number.MAX_SAFE_INTEGER;
  expect(JSON.parse(JSON.stringify(calculateLineTotals(large)))).toEqual({
    netHalere: maximum,
    vatHalere: 0,
    grossHalere: maximum,
  });
  expect(() => calculateLineTotals({ ...one, quantity: "4503599627370496", vatRate: 100 })).toThrow(
    RangeError
  );
  expect(() => calculateLineTotals({ ...one, quantity: "10000000000000000" })).toThrow(RangeError);
  expect(() => calculateDraftTotals([large, one])).toThrow(RangeError);
  const discount = { ...large, priceHalere: -1 };
  expect(calculateDraftTotals([large, discount])).toEqual(zero);
  expect(() => calculateDraftTotals([discount, large, one])).toThrow(RangeError);
  expect(() => calculateDraftTotals([large, discount, { ...one, priceHalere: -1 }])).toThrow(
    RangeError
  );
});

it("rounds imported discounts symmetrically at a half haléř for both net and VAT", () => {
  const sale = { quantity: "0,125", priceHalere: 4, vatRate: 50 };
  const discount = { ...sale, priceHalere: -4 };
  expect(calculateLineTotals(discount)).toEqual({ netHalere: -1, vatHalere: -1, grossHalere: -2 });
  expect(calculateDraftTotals([sale, discount])).toEqual(zero);
  expect(totalsByVatRate([sale, discount, { ...one, priceHalere: -1 }])).toEqual([
    { rate: 0, netHalere: -1, vatHalere: 0, grossHalere: -1 },
    { rate: 50, ...zero },
  ]);
});

it("rejects malformed or nonpositive quantities, fractional haléře and invalid percentages", () => {
  for (const quantity of ["", "0", "0,000", "-1", "1.2345", "1,2.3", "1e2"]) {
    expect(() => calculateLineTotals({ ...one, quantity })).toThrow(RangeError);
  }
  for (const priceHalere of [-0.1, 0.1, NaN, 100_000_000_000_000, -100_000_000_000_000]) {
    expect(() => calculateLineTotals({ ...one, priceHalere })).toThrow(RangeError);
  }
  for (const vatRate of [-1, 1.5, 101, Infinity]) {
    expect(() => calculateLineTotals({ ...one, vatRate })).toThrow(RangeError);
  }
});
