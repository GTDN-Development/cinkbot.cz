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
