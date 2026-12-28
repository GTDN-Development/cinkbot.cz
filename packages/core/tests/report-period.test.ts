import { expect, it } from "vitest";
import { reportRange, calendarRange } from "../src/report-period.ts";

it("keeps reports inclusive through today and exports at the end of their calendar period", () => {
  const day = "2026-05-18";
  expect(reportRange("year", day)).toEqual({ from: "2026-01-01", to: day });
  expect(reportRange("month", day)).toEqual({ from: "2026-05-01", to: day });
  expect(reportRange("quarter", day)).toEqual({ from: "2026-04-01", to: day });
  expect(reportRange("previousQuarter", "2026-01-01")).toEqual({
    from: "2025-10-01",
    to: "2025-12-31",
  });
  expect(reportRange("previousYear", day)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  expect(reportRange("all", day)).toEqual({ from: null, to: day });
  expect(reportRange("fiveYears", day)).toEqual({ from: "2022-01-01", to: day });
  expect(calendarRange("year", day).to).toBe("2026-12-31");
  expect(calendarRange("month", day).to).toBe("2026-05-31");
});
it("handles February and January without local time or fixed day offsets", () => {
  expect(reportRange("previousMonth", "2024-03-15").to).toBe("2024-02-29");
  expect(reportRange("rollingYear", "2024-02-29").from).toBe("2023-03-01");
  expect(reportRange("rollingYear", "2025-02-28").from).toBe("2024-02-29");
  expect(reportRange("rollingYear", "2026-05-18").from).toBe("2025-05-19");
  expect(reportRange("year", "2027-01-01")).toEqual({ from: "2027-01-01", to: "2027-01-01" });
});
