import type { ExportFormat } from "@cinkbot/core/accounting";
export { exportLimits, exportFormat, type ExportFormat } from "@cinkbot/core/accounting";

export const formats = {
  bundle: [
    "Podklady pro účetní (ZIP)",
    "Přehled pro Excel a každý doklad ve dvou souborech. PDF ke čtení a ISDOC pro import.",
  ],
  pdf: ["Faktury v PDF (ZIP)", "Každý doklad jako samostatné PDF v původním vzhledu."],
  isdoc: ["ISDOC 6.0.2 (ZIP)", "Každý doklad jako soubor .isdoc pro import do účetního programu."],
  excel: [
    "CSV pro Excel",
    "Středník a desetinná čárka. IČO a variabilní symbol načtěte v Excelu jako text, aby zůstaly úvodní nuly.",
  ],
  csv: ["CSV", "UTF-8 s čárkou a desetinnou tečkou. Jeden řádek na doklad."],
} as const;

export function exportName(
  format: ExportFormat,
  from: string,
  to: string,
  slug?: string,
  selected = false
) {
  const csv = format === "csv" || format === "excel";
  const label = { bundle: "podklady", pdf: "pdf", isdoc: "isdoc", excel: "excel", csv: "prehled" };
  return (
    "cinkbot-" +
    (selected ? "vyber-" : "") +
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
