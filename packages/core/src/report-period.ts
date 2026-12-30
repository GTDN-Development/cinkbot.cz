import { z } from "zod";
import { pragueToday } from "./supplier.ts";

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

export const reportDate = z.iso.date().regex(/^[1-9]/);
export const reportWindowFields = {
  period: reportPeriod
    .optional()
    .describe(
      "Defaults to year (January 1 through today in Prague). Use all for full history. Omit when specifying from and to."
    ),
  from: reportDate
    .optional()
    .describe("Inclusive first date. Supply both from and to instead of period."),
  to: reportDate.optional().describe("Inclusive last date, no later than today in Prague."),
};
type ReportWindow = { period?: ReportPeriod; from?: string; to?: string };

export function validReportWindow({ period, from, to }: ReportWindow) {
  if (from === undefined && to === undefined) return true;
  return (
    period === undefined &&
    from !== undefined &&
    to !== undefined &&
    from <= to &&
    to <= pragueToday()
  );
}

export const reportWindowError = {
  message: "Choose a period or supply both from and to in date order through today in Prague.",
};

export function resolveReportWindow({ period, from, to }: ReportWindow, today: string) {
  if (from && to) return { from, to };
  return reportRange(period ?? "year", today);
}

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
