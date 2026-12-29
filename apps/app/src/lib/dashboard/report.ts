import type { Cookies } from "@sveltejs/kit";
import { reportPeriod, reportRange, type ReportPeriod } from "@cinkbot/core/report-period";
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

export function rangeLabel(period: ReportPeriod, today: string) {
  const { from, to } = reportRange(period, today);
  if (!from) return "Do " + date(to);
  if (from === to) return date(to);
  const start =
    from.slice(0, 4) === to.slice(0, 4)
      ? Number(from.slice(8)) + ". " + Number(from.slice(5, 7)) + "."
      : date(from);
  return start + " – " + date(to);
}

export function linkPeriod(value: string | null, overview = false) {
  const parsed = reportPeriod.safeParse(value);
  return parsed.success && (overview || parsed.data !== "fiveYears") ? parsed.data : undefined;
}

// A small browser preference lets SSR skip a collapsed block entirely. Store no financial data.
// An explicit link takes precedence without becoming the user's saved default.
export function reportSettings(
  cookies: Cookies,
  userId: string,
  profileId: string,
  screen: "overview" | "customers" | "invoices" | "contact"
) {
  const key = "cb-report-v1-" + encodeURIComponent(JSON.stringify([userId, profileId, screen]));
  const [period, hidden, quarters, year] = (cookies.get(key) ?? "").split(".");
  return {
    key,
    period: linkPeriod(period, screen === "overview") ?? "year",
    hidden: hidden === "1",
    quarters: quarters === "1",
    year: year && /^[1-9]\d{3}$/.test(year) ? Number(year) : undefined,
  };
}
export type ReportSettings = ReturnType<typeof reportSettings>;

export function saveReport(settings: ReportSettings) {
  const { key, period, hidden, quarters, year } = settings;
  const value = [period, Number(hidden), Number(quarters), year ?? ""].join(".");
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
