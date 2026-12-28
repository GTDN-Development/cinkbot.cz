import { expect, it } from "vitest";
import { flatTaxAdvances, flatTaxReview, flatTaxReviewedOn } from "../src/flat-tax.ts";

it("reminds maintainers to review mid-year changes and gaps before the year turns", () => {
  expect(flatTaxReview(flatTaxReviewedOn)).toBeUndefined();
  expect(flatTaxReview("2027-04-01")).toMatch(/mid-year/);
  expect(flatTaxReview("2027-11-01")).toMatch(/2028-01/);
});

it("only shows verified periods and previews next month's new schedule separately", () => {
  expect(flatTaxAdvances("2026-06", 1)).toEqual([]);
  expect(flatTaxAdvances("2026-07", 1)).toMatchObject([{ month: "2026-07", amountCzk: 9162 }]);
  expect(flatTaxAdvances("2026-12", 1)).toMatchObject([
    { month: "2026-12", amountCzk: 9162, withEetOffCzk: undefined },
    { month: "2027-01", amountCzk: 9661, withEetOffCzk: 11061 },
  ]);
  expect(flatTaxAdvances("2027-01", 1)).toHaveLength(1);
  expect(flatTaxAdvances("2027-12", 1)).toMatchObject([{ month: "2027-12", amountCzk: 9661 }]);
  expect(flatTaxAdvances("2028-01", 1)).toEqual([]);
  expect(flatTaxAdvances("2027-13", 1)).toEqual([]);
  expect(flatTaxAdvances("2027-12", 4)).toEqual([]);
});

it("keeps the first-band alternative separate from the other bands", () => {
  for (const month of ["2026-11", "2027-02"]) {
    expect(flatTaxAdvances(month, 2)).toMatchObject([
      { amountCzk: 16745, withEetOffCzk: undefined },
    ]);
    expect(flatTaxAdvances(month, 3)).toMatchObject([
      { amountCzk: 27139, withEetOffCzk: undefined },
    ]);
    expect(flatTaxAdvances(month, 3)[0].source).toMatch(/^https:\/\/financnisprava\.gov\.cz\//);
  }
});
