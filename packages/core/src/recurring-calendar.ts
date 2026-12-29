export type Interval = {
  unit: "days" | "months";
  every: number;
  monthEnd: boolean;
  anchorDay: number;
};

const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Prague",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
});

export function pragueTime(now = new Date()) {
  return clock.format(now);
}

// The caller supplies Prague calendar dates. UTC arithmetic keeps each day the same length.
const dayMs = 86_400_000;

function isoDate(day: Date) {
  const year = day.getUTCFullYear();
  if (!(year >= 1000 && year <= 9999)) throw new RangeError("Invalid invoice date.");
  return day.toISOString().slice(0, 10);
}

function parseDate(date: string) {
  const day = new Date(date + "T00:00:00Z");
  if (isoDate(day) !== date) throw new RangeError("Invalid calendar date.");
  return day;
}

function checkInterval({ every, anchorDay }: Interval) {
  if (!Number.isSafeInteger(every) || every < 1)
    throw new RangeError("Expected a positive whole interval.");
  if (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31)
    throw new RangeError("Expected an anchor day from 1 to 31.");
}

function inMonth(day: Date, months: number, anchorDay: number) {
  const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + months + 1, 0));
  last.setUTCDate(Math.min(anchorDay, last.getUTCDate()));
  return last;
}

function monthDistance(start: Date, end: Date) {
  const years = end.getUTCFullYear() - start.getUTCFullYear();
  return years * 12 + end.getUTCMonth() - start.getUTCMonth();
}

export function offsetDate(date: string, days: number) {
  if (!Number.isSafeInteger(days)) throw new RangeError("Expected a whole number of days.");
  return isoDate(new Date(parseDate(date).getTime() + days * dayMs));
}

export function previousMonthEnd(date: string) {
  return isoDate(inMonth(parseDate(date), -1, 31));
}

export function scheduleDate(date: string, interval: Interval) {
  checkInterval(interval);
  const day = parseDate(date);
  return interval.monthEnd ? isoDate(inMonth(day, 0, 31)) : date;
}

function advance(day: Date, interval: Interval, steps = 1) {
  const distance = steps * interval.every;
  return interval.unit === "days"
    ? new Date(day.getTime() + distance * dayMs)
    : inMonth(day, distance, interval.monthEnd ? 31 : interval.anchorDay);
}

export function followingDate(date: string, interval: Interval) {
  checkInterval(interval);
  return isoDate(advance(parseDate(date), interval));
}

function resume(day: Date, interval: Interval, minimum: Date) {
  checkInterval(interval);
  if (day >= minimum) return day;
  const distance =
    interval.unit === "days"
      ? (minimum.getTime() - day.getTime()) / dayMs
      : monthDistance(day, minimum);
  const candidate = advance(day, interval, Math.max(1, Math.ceil(distance / interval.every)));
  // The target month may be right but its scheduled day may already have passed.
  return candidate < minimum ? advance(candidate, interval) : candidate;
}

export function firstOnOrAfter(date: string, interval: Interval, minimum: string) {
  return isoDate(resume(parseDate(date), interval, parseDate(minimum)));
}

type Schedule = {
  nextDate: string;
  endDate: string | null;
  interval: Interval;
  netHalere: number;
};

function empty() {
  return { count: 0, netHalere: 0n };
}

function record(sum: ReturnType<typeof empty>, amount: bigint) {
  sum.count++;
  sum.netHalere += amount;
}

function serialize({ count, netHalere }: ReturnType<typeof empty>) {
  return { count, netHalere: netHalere.toString() };
}

/** Project active schedules from today through the end of the twelfth displayed month. */
export function forecast(schedules: readonly Schedule[], today: string) {
  const start = parseDate(today);
  const cutoff = start.getTime() + 30 * dayMs;
  const last = inMonth(start, 11, 31);
  const months = Array.from({ length: 12 }, (_, i) => ({
    month: isoDate(inMonth(start, i, 1)).slice(0, 7),
    ...empty(),
  }));
  const next30 = empty();
  const thisYear = empty();
  const total = empty();

  for (const { nextDate, endDate, interval, netHalere } of schedules) {
    if (!Number.isSafeInteger(netHalere)) throw new RangeError("Expected whole haléře.");
    const amount = BigInt(netHalere);
    const end = endDate === null ? last : parseDate(endDate);
    let day = resume(parseDate(nextDate), interval, start);
    while (day <= last && day <= end) {
      record(months[monthDistance(start, day)], amount);
      if (day.getTime() < cutoff) record(next30, amount);
      if (day.getUTCFullYear() === start.getUTCFullYear()) record(thisYear, amount);
      record(total, amount);
      day = advance(day, interval);
    }
  }
  return {
    months: months.map((row) => ({ month: row.month, ...serialize(row) })),
    next30: serialize(next30),
    thisYear: serialize(thisYear),
    total: serialize(total),
  };
}

export function periodLabel({ unit, every }: Interval) {
  if (unit === "days") return `${every} ${every === 1 ? "den" : every <= 4 ? "dny" : "dní"}`;
  if (every === 1) return "Měsíčně";
  if (every === 3) return "Čtvrtletně";
  if (every === 6) return "Pololetně";
  if (every === 12) return "Ročně";
  return `${every} ${every <= 4 ? "měsíce" : "měsíců"}`;
}
