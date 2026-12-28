// Standard monthly advances in whole CZK. Each period is inclusive and must
// end explicitly. Never extrapolate, infer eligibility or apply a tax credit.
type Schedule = {
  from: string;
  through: string;
  monthlyCzk: [number, number, number];
  firstBandWithEetOffCzk?: number;
  source: string;
};

const source =
  "https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/pausalni-dan/informace-k-institutu-pausalni-dane-pro-rok";

export const flatTaxReviewedOn = "2026-12-28";

// The first band changed in July 2026. A prior overpayment is individual.
const schedules: Schedule[] = [
  { from: "2026-07", through: "2026-12", monthlyCzk: [9162, 16745, 27139], source },
  {
    from: "2027-01",
    through: "2027-12",
    monthlyCzk: [9661, 16745, 27139],
    firstBandWithEetOffCzk: 11061,
    source,
  },
];

export const flatTaxInformation =
  "https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/pausalni-dan/obecne-informace";

function addMonths(month: string, count: number) {
  const [year, part] = month.split("-").map(Number);
  return new Date(Date.UTC(year, part - 1 + count, 1)).toISOString().slice(0, 7);
}

// Keep this independent of release dates. A missing future table is a review
// reminder for maintainers, never a reason to block unrelated releases.
export function flatTaxReview(today: string) {
  const month = today.slice(0, 7);
  for (const offset of [0, 1, 2]) {
    const target = addMonths(month, offset);
    if (!flatTaxAdvances(target, 1).length)
      return "No verified Czech flat-tax advance for " + target + ". Check " + source;
  }
  if (Date.parse(today) - Date.parse(flatTaxReviewedOn) >= 90 * 86_400_000)
    return (
      "Review Czech flat-tax advances for mid-year changes. Last checked " +
      flatTaxReviewedOn +
      ". See " +
      source
    );
}

export function flatTaxAdvances(month: string, band: number) {
  if (!Number.isInteger(band) || band < 1 || band > 3 || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    return [];
  const current = schedules.find((period) => period.from <= month && month <= period.through);
  if (!current) return [];
  const next = addMonths(month, 1);
  const upcoming = schedules.find((period) => period.from === next);
  const periods = upcoming ? [current, upcoming] : [current];
  return periods.map((period) => ({
    month: period === current ? month : period.from,
    amountCzk: period.monthlyCzk[band - 1],
    withEetOffCzk: band === 1 ? period.firstBandWithEetOffCzk : undefined,
    source: period.source,
  }));
}
