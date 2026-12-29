import { expect, it } from "vitest";
import {
  firstOnOrAfter,
  followingDate,
  forecast,
  type Interval,
  offsetDate,
  periodLabel,
  previousMonthEnd,
  pragueTime,
  scheduleDate,
} from "../src/recurring-calendar.ts";

it("compares local minutes across both Prague clock changes", () => {
  expect(pragueTime(new Date("2026-03-29T00:59:59Z"))).toBe("01:59");
  expect(pragueTime(new Date("2026-03-29T01:00:00Z"))).toBe("03:00");
  expect(pragueTime(new Date("2026-10-25T00:30:00Z"))).toBe("02:30");
  expect(pragueTime(new Date("2026-10-25T01:30:00Z"))).toBe("02:30");
  expect(pragueTime(new Date("2026-10-25T23:00:00Z"))).toBe("00:00");
});

function days(every: number): Interval {
  return { unit: "days", every, monthEnd: false, anchorDay: 1 };
}

function months(anchorDay: number, every = 1): Interval {
  return { unit: "months", every, monthEnd: false, anchorDay };
}

it("keeps the first date unless month end is selected, even for longer intervals", () => {
  const quarterly = months(31, 3);
  expect(scheduleDate("2028-02-06", quarterly)).toBe("2028-02-06");
  const end = { ...quarterly, anchorDay: 6, monthEnd: true };
  const first = scheduleDate("2028-02-06", end);
  expect(first).toBe("2028-02-29");
  expect(scheduleDate(first, end)).toBe(first);
  expect(followingDate(first, end)).toBe("2028-05-31");
});

it("restores the original monthly or yearly anchor after short months", () => {
  const monthly = months(31);
  const february = followingDate("2027-01-31", monthly);
  expect(february).toBe("2027-02-28");
  expect(followingDate(february, monthly)).toBe("2027-03-31");
  expect(followingDate("2027-02-28", months(30))).toBe("2027-03-30");
  expect(followingDate("2028-02-29", months(29, 12))).toBe("2029-02-28");
  expect(followingDate("2031-02-28", months(29, 12))).toBe("2032-02-29");
});

it("counts calendar days across Prague clock changes and calendar boundaries", () => {
  expect(followingDate("2027-03-27", days(7))).toBe("2027-04-03");
  expect(followingDate("2027-10-30", days(14))).toBe("2027-11-13");
  expect(offsetDate("2028-01-01", -1)).toBe("2027-12-31");
  expect(offsetDate("2028-02-28", 2)).toBe("2028-03-01");
  expect(previousMonthEnd("2028-03-31")).toBe("2028-02-29");
  expect(previousMonthEnd("2028-01-01")).toBe("2027-12-31");
});

it("skips missed occurrences but keeps a due or future date when resuming", () => {
  const quarterly = months(30, 3);
  expect(firstOnOrAfter("2027-11-30", quarterly, "2027-11-01")).toBe("2027-11-30");
  expect(firstOnOrAfter("2027-11-30", quarterly, "2028-02-29")).toBe("2028-02-29");
  expect(firstOnOrAfter("2027-11-30", quarterly, "2028-05-31")).toBe("2028-08-30");
  expect(firstOnOrAfter("2028-05-30", quarterly, "2028-05-31")).toBe("2028-08-30");
  expect(firstOnOrAfter("2028-01-01", days(7), "2028-01-08")).toBe("2028-01-08");
  expect(firstOnOrAfter("2028-01-01", days(7), "2028-01-09")).toBe("2028-01-15");
  expect(firstOnOrAfter("1000-01-01", days(1), "9999-12-31")).toBe("9999-12-31");
});

it("rejects normalized invalid dates, year overflow and intervals that cannot advance", () => {
  expect(() => scheduleDate("2027-02-29", months(29))).toThrow(RangeError);
  expect(() => offsetDate("2028-13-01", 0)).toThrow(RangeError);
  expect(() => previousMonthEnd("1000-01-01")).toThrow(RangeError);
  expect(() => followingDate("9999-12-31", months(31))).toThrow(RangeError);
  expect(() => firstOnOrAfter("9999-12-30", days(7), "9999-12-31")).toThrow(RangeError);
  for (const interval of [days(0), days(-1), days(0.5), months(0), months(32)]) {
    expect(() => followingDate("2028-01-01", interval)).toThrow(RangeError);
  }
});

it("forecasts future occurrences through the inclusive end date and the last chart month", () => {
  const result = forecast(
    [
      { nextDate: "2027-12-19", endDate: "2028-01-19", interval: days(1), netHalere: 10 },
      { nextDate: "2027-10-31", endDate: "2028-02-29", interval: months(31), netHalere: 100 },
      { nextDate: "2028-11-30", endDate: null, interval: months(30), netHalere: 200 },
      { nextDate: "2028-12-01", endDate: null, interval: days(1), netHalere: 300 },
      { nextDate: "2027-01-01", endDate: "2027-12-19", interval: days(1), netHalere: 400 },
    ],
    "2027-12-20"
  );
  expect(result.months).toHaveLength(12);
  expect(result.months.slice(0, 4)).toEqual([
    { month: "2027-12", count: 13, netHalere: "220" },
    { month: "2028-01", count: 20, netHalere: "290" },
    { month: "2028-02", count: 1, netHalere: "100" },
    { month: "2028-03", count: 0, netHalere: "0" },
  ]);
  expect(result.months[11]).toEqual({ month: "2028-11", count: 1, netHalere: "200" });
  expect(result.next30).toEqual({ count: 31, netHalere: "400" });
  expect(result.thisYear).toEqual({ count: 13, netHalere: "220" });
  expect(result.total).toEqual({ count: 35, netHalere: "810" });
});

it("keeps forecast sums exact and JSON safe above the safe integer range", () => {
  const today = "2028-01-01";
  const schedule = { nextDate: today, endDate: today, interval: days(1) };
  const result = forecast(
    [
      { ...schedule, netHalere: Number.MAX_SAFE_INTEGER },
      { ...schedule, netHalere: 2 },
    ],
    today
  );
  const sum = { count: 2, netHalere: "9007199254740993" };
  expect(result.months[0]).toEqual({ month: "2028-01", ...sum });
  expect(result.next30).toEqual(sum);
  expect(result.thisYear).toEqual(sum);
  expect(result.total).toEqual(sum);
});

it("labels presets and custom periods in Czech", () => {
  expect([1, 4, 7, 14].map((n) => periodLabel(days(n)))).toEqual([
    "1 den",
    "4 dny",
    "7 dní",
    "14 dní",
  ]);
  expect([1, 2, 3, 5, 6, 12].map((n) => periodLabel(months(1, n)))).toEqual([
    "Měsíčně",
    "2 měsíce",
    "Čtvrtletně",
    "5 měsíců",
    "Pololetně",
    "Ročně",
  ]);
});
