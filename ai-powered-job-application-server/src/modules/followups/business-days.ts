/**
 * Bangladesh business-day calendar (Step 24, D-10).
 *
 * Working days are Sunday–Thursday; Friday and Saturday are non-working.
 * Public holidays are intentionally NOT excluded in this release — the
 * calendar is isolated here so an optional holiday list can be added later
 * without touching callers.
 *
 * All calculations operate on **Asia/Dhaka calendar dates**: an anchor
 * instant is first converted to its Dhaka local date, whole calendar days
 * are advanced counting only working days landed on, and the due date is
 * returned as Dhaka midnight of the landing date (stored as a UTC instant).
 * This avoids the classic UTC/local off-by-one around midnight.
 */

export const BANGLADESH_TIME_ZONE = "Asia/Dhaka";

/** Sunday=0 … Saturday=6 (JS `getUTCDay` convention for a calendar date). */
export type BangladeshDateParts = {
  year: number;
  month: number; // 1–12
  day: number; // 1–31
};

const dtf = new Intl.DateTimeFormat("en-CA", {
  timeZone: BANGLADESH_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const dtfWithOffset = new Intl.DateTimeFormat("en-US", {
  timeZone: BANGLADESH_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZoneName: "longOffset",
});

/** Dhaka local calendar date containing the given instant. */
export function getBangladeshDateParts(instant: Date): BangladeshDateParts {
  const parts = dtf.formatToParts(instant);
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? NaN);
  return { year: get("year"), month: get("month"), day: get("day") };
}

function weekdayOf(parts: BangladeshDateParts): number {
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

/** Sunday–Thursday are working days; Friday (5) and Saturday (6) are not. */
export function isBangladeshWorkingWeekday(weekday: number): boolean {
  return weekday >= 0 && weekday <= 4;
}

export function isBangladeshBusinessDay(instant: Date): boolean {
  return isBangladeshWorkingWeekday(weekdayOf(getBangladeshDateParts(instant)));
}

/** Offset of Asia/Dhaka from UTC at the given instant, in milliseconds. */
function dhakaOffsetMs(instant: Date): number {
  const parts = dtfWithOffset.formatToParts(instant);
  const tzName = parts.find((part) => part.type === "timeZoneName")?.value ?? "";
  const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(tzName);
  if (!match) return 6 * 3_600_000; // Bangladesh has observed UTC+6 (no DST) since 2009.
  const sign = match[1] === "-" ? -1 : 1;
  const hours = Number(match[2]);
  const minutes = Number(match[3] ?? 0);
  return sign * (hours * 3_600_000 + minutes * 60_000);
}

/** UTC instant of Dhaka midnight at the start of the given calendar date. */
export function bangladeshMidnightUtc(parts: BangladeshDateParts): Date {
  const utcMidnight = Date.UTC(parts.year, parts.month - 1, parts.day);
  const offset = dhakaOffsetMs(new Date(utcMidnight));
  return new Date(utcMidnight - offset);
}

function addCalendarDays(parts: BangladeshDateParts, days: number): BangladeshDateParts {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

/**
 * Add `count` Bangladesh business days to an anchor instant.
 *
 * Counting starts the day *after* the anchor's Dhaka calendar date: each
 * subsequent calendar day that is a working day (Sun–Thu) counts 1, and the
 * `count`-th working day is the landing date. The result is Dhaka midnight
 * at the start of the landing date (a UTC instant).
 *
 * Examples (2026-12-10 is a Thursday):
 * - Thu + 1 BD → Sun (Fri/Sat skipped)
 * - Thu + 5 BD → the following Thu
 * - Fri + 1 BD → Sun
 */
export function addBangladeshBusinessDays(anchor: Date, count: number): Date {
  if (!Number.isInteger(count) || count < 0) {
    throw new Error("count must be a non-negative integer");
  }
  let parts = getBangladeshDateParts(anchor);
  let remaining = count;
  while (remaining > 0) {
    parts = addCalendarDays(parts, 1);
    if (isBangladeshWorkingWeekday(weekdayOf(parts))) {
      remaining -= 1;
    }
  }
  return bangladeshMidnightUtc(parts);
}

/**
 * Number of Bangladesh business days in the half-open interval
 * (from, to] measured by Dhaka calendar dates: business days landed on
 * strictly after `from`'s date up to and including `to`'s date. Returns 0
 * when `to` is on or before `from`'s calendar date.
 */
export function bangladeshBusinessDaysBetween(from: Date, to: Date): number {
  const start = getBangladeshDateParts(from);
  const end = getBangladeshDateParts(to);
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);
  if (endMs <= startMs) return 0;
  let count = 0;
  let cursor: BangladeshDateParts = start;
  while (Date.UTC(cursor.year, cursor.month - 1, cursor.day) < endMs) {
    cursor = addCalendarDays(cursor, 1);
    if (isBangladeshWorkingWeekday(weekdayOf(cursor))) count += 1;
  }
  return count;
}

/** True once `now` reaches the Dhaka calendar date of `dueInstant`. */
export function isBangladeshDue(dueInstant: Date, now: Date): boolean {
  const due = getBangladeshDateParts(dueInstant);
  const current = getBangladeshDateParts(now);
  const dueMs = Date.UTC(due.year, due.month - 1, due.day);
  const currentMs = Date.UTC(current.year, current.month - 1, current.day);
  return currentMs >= dueMs;
}
