import { flatTaxReview } from "../src/flat-tax.ts";
import { pragueToday } from "../src/supplier.ts";

const warning = flatTaxReview(pragueToday());
if (warning) {
  const prefix = process.env.GITHUB_ACTIONS
    ? "::warning file=packages/core/src/flat-tax.ts::"
    : "Warning: ";
  console.warn(prefix + warning);
}
