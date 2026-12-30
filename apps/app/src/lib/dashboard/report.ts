import type { Cookies } from "@sveltejs/kit";
import type { PreferenceDefaults } from "@cinkbot/core";
import {
  reportDate,
  reportPeriod,
  validReportWindow,
  type ReportPeriod,
} from "@cinkbot/core/report-period";
import { date } from "../invoices/format.ts";
import { periods } from "../invoices/export.ts";

export const reportLabels: Record<ReportPeriod, string> = {
  year: "Letos",
  previousYear: "Loni",
  month: periods.month,
  previousMonth: periods.previousMonth,
  quarter: periods.quarter,
  previousQuarter: periods.previousQuarter,
  rollingYear: "Posledních 12 měsíců",
  fiveYears: "Posledních 5 let",
  all: "Celá historie",
};

export type PeriodSelection = { period: ReportPeriod } | { from: string; to: string };

export function selection(input: {
  period?: ReportPeriod | "custom";
  from?: string | null;
  to?: string;
}): PeriodSelection {
  if (input.period && input.period !== "custom") return { period: input.period };
  if (input.from && input.to) return { from: input.from, to: input.to };
  return { period: "year" };
}

export function rangeLabel({ from, to }: { from: string | null; to: string }) {
  if (!from) return "Do " + date(to);
  if (from === to) return date(to);
  const start =
    from.slice(0, 4) === to.slice(0, 4)
      ? Number(from.slice(8)) + ". " + Number(from.slice(5, 7)) + "."
      : date(from);
  return start + " – " + date(to);
}

function customPeriod(from: string | null, to: string | null): PeriodSelection | undefined {
  if (!from || !to || !reportDate.safeParse(from).success || !reportDate.safeParse(to).success)
    return;
  if (validReportWindow({ from, to })) return { from, to };
}

export function linkPeriod(
  params: Pick<URLSearchParams, "get" | "has">
): PeriodSelection | undefined {
  if (params.has("from") || params.has("to")) {
    if (!params.has("period")) return customPeriod(params.get("from"), params.get("to"));
    return;
  }
  const parsed = reportPeriod.safeParse(params.get("period"));
  if (parsed.success) return { period: parsed.data };
}

export function setPeriod(params: URLSearchParams, next: PeriodSelection) {
  for (const key of ["period", "from", "to"]) params.delete(key);
  for (const [key, value] of Object.entries(next)) params.set(key, value);
}

function savedPeriod(value: string): PeriodSelection {
  const [from, to] = value.split("/");
  if (to) return customPeriod(from, to) ?? { period: "year" };
  return { period: reportPeriod.safeParse(value).data ?? "year" };
}

// A small browser preference lets SSR skip a collapsed block entirely. Store no financial data.
// An explicit link takes precedence without becoming the user's saved default.
export function reportSettings(
  cookies: Cookies,
  userId: string,
  profileId: string,
  screen: "overview" | "customers" | "invoices" | "contact",
  defaults?: PreferenceDefaults | null
) {
  const key = "cb-report-v1-" + encodeURIComponent(JSON.stringify([userId, profileId, screen]));
  const [period, hidden, quarters, year] = (cookies.get(key) ?? "").split(".");
  return {
    key,
    period: savedPeriod(period || defaults?.[screen] || "year"),
    hidden:
      hidden === undefined
        ? screen === "customers"
          ? !!defaults?.hideCustomersReport
          : screen === "invoices" && !!defaults?.hideInvoicesReport
        : hidden === "1",
    quarters: quarters === undefined ? !!defaults?.quarters : quarters === "1",
    year: year && /^[1-9]\d{3}$/.test(year) ? Number(year) : undefined,
  };
}
export type ReportSettings = ReturnType<typeof reportSettings>;

export function saveReport(settings: ReportSettings) {
  const { key, period: selected, hidden, quarters, year } = settings;
  const saved = "period" in selected ? selected.period : selected.from + "/" + selected.to;
  const value = [saved, Number(hidden), Number(quarters), year ?? ""].join(".");
  try {
    document.cookie =
      key +
      "=" +
      value +
      "; Path=/p; SameSite=Lax; Max-Age=31536000" +
      (location.protocol === "https:" ? "; Secure" : "");
  } catch {
    // The local controls and explicit URL still work if storage is disabled.
  }
}
