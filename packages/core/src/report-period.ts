import { z } from "zod";

export const reportPeriod = z.enum([
  "year",
  "previousYear",
  "month",
  "previousMonth",
  "quarter",
  "previousQuarter",
  "rollingYear",
  "fiveYears",
  "all",
]);
export type ReportPeriod = z.infer<typeof reportPeriod>;
export type CalendarPeriod = Exclude<ReportPeriod, "rollingYear" | "fiveYears" | "all">;

// Work in calendar dates. The caller supplies the current day in Prague.
export function calendarRange(period: CalendarPeriod, today: string) {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  const quarter = month - (month % 3);
  const ranges = {
    month: [month, 1],
    previousMonth: [month - 1, 1],
    quarter: [quarter, 3],
    previousQuarter: [quarter - 3, 3],
    year: [0, 12],
    previousYear: [-12, 12],
  } as const;
  const [start, length] = ranges[period];
  const day = (offset: number, date: number) =>
    new Date(Date.UTC(year, offset, date)).toISOString().slice(0, 10);
  return { from: day(start, 1), to: day(start + length, 0) };
}

// Both endpoints are inclusive. Exports keep full calendar periods.
export function reportRange(period: ReportPeriod, today: string) {
  if (period === "all") return { from: null, to: today };
  const year = Number(today.slice(0, 4));
  if (period === "fiveYears") return { from: year - 4 + "-01-01", to: today };
  if (period === "rollingYear") {
    // At Feb 29 the anniversary in the previous year is Feb 28.
    const month = Number(today.slice(5, 7)) - 1;
    const day = today.endsWith("-02-29") ? 28 : Number(today.slice(8));
    return {
      from: new Date(Date.UTC(year - 1, month, day + 1)).toISOString().slice(0, 10),
      to: today,
    };
  }
  const { from, to } = calendarRange(period, today);
  return { from, to: to > today ? today : to };
}
