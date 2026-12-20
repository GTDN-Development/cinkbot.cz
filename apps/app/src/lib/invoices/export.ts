import { z } from "zod";

export const exportFormat = z.enum(["bundle", "pdf", "isdoc", "excel", "csv"]);
export type ExportFormat = z.infer<typeof exportFormat>;

// Complete each download before sending any bytes. PDF generation is the
// expensive path, while tabular and XML exports can cover longer periods.
export const exportLimits = {
  bundle: 100,
  pdf: 100,
  isdoc: 1000,
  excel: 5000,
  csv: 5000,
} satisfies Record<ExportFormat, number>;

export function exportName(format: ExportFormat, from: string, to: string, slug?: string) {
  const csv = format === "csv" || format === "excel";
  const label = { bundle: "podklady", pdf: "pdf", isdoc: "isdoc", excel: "excel", csv: "prehled" };
  return (
    "cinkbot-" +
    label[format] +
    "-" +
    (slug ? slug + "-" : "") +
    from +
    "_" +
    to +
    (csv ? ".csv" : ".zip")
  );
}

export const periods = {
  month: "Tento měsíc",
  previousMonth: "Minulý měsíc",
  quarter: "Toto čtvrtletí",
  previousQuarter: "Minulé čtvrtletí",
  year: "Tento rok",
  previousYear: "Minulý rok",
  custom: "Vlastní období",
} as const;
export type Period = keyof typeof periods;

export function periodDates(period: Exclude<Period, "custom">, today: string) {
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
  } as const satisfies Record<Exclude<Period, "custom">, readonly [number, number]>;
  const [start, length] = ranges[period];
  const day = (offset: number, date: number) =>
    new Date(Date.UTC(year, offset, date)).toISOString().slice(0, 10);
  return { from: day(start, 1), to: day(start + length, 0) };
}
