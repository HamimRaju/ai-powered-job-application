import assert from "node:assert/strict";
import test from "node:test";
import {
  addBangladeshBusinessDays,
  bangladeshBusinessDaysBetween,
  bangladeshMidnightUtc,
  getBangladeshDateParts,
  isBangladeshBusinessDay,
  isBangladeshDue,
} from "../src/modules/followups/business-days";

// Known weekdays (2026): Dec 10 Thu, Dec 11 Fri, Dec 12 Sat, Dec 13 Sun,
// Dec 14 Mon, Dec 15 Tue, Dec 16 Wed, Dec 17 Thu. Jan 1 2027 Fri.

function dhaka(year: number, month: number, day: number, hour = 12, minute = 0): Date {
  // Build an instant whose Dhaka wall-clock is the given local time:
  // Dhaka is UTC+6, so local 12:00 == 06:00Z.
  return new Date(Date.UTC(year, month - 1, day, hour - 6, minute));
}

test("working days are Sunday–Thursday; Friday/Saturday are excluded", () => {
  assert.equal(isBangladeshBusinessDay(dhaka(2026, 12, 10)), true); // Thu
  assert.equal(isBangladeshBusinessDay(dhaka(2026, 12, 11)), false); // Fri
  assert.equal(isBangladeshBusinessDay(dhaka(2026, 12, 12)), false); // Sat
  assert.equal(isBangladeshBusinessDay(dhaka(2026, 12, 13)), true); // Sun
  assert.equal(isBangladeshBusinessDay(dhaka(2026, 12, 14)), true); // Mon
});

test("add 5 business days: Thursday anchor lands the following Thursday", () => {
  const due = addBangladeshBusinessDays(dhaka(2026, 12, 10), 5);
  assert.deepEqual(getBangladeshDateParts(due), { year: 2026, month: 12, day: 17 });
  // Due instant is Dhaka midnight (18:00Z previous day).
  assert.equal(due.toISOString(), "2026-12-16T18:00:00.000Z");
});

test("add 7 business days from a Sunday lands the following Tuesday", () => {
  // Sun 13 (+1 Mon, +2 Tue, +3 Wed, +4 Thu, skip Fri/Sat, +5 Sun, +6 Mon, +7 Tue 22)
  const due = addBangladeshBusinessDays(dhaka(2026, 12, 13), 7);
  assert.deepEqual(getBangladeshDateParts(due), { year: 2026, month: 12, day: 22 });
});

test("Friday/Saturday anchors count from the next working day", () => {
  assert.deepEqual(getBangladeshDateParts(addBangladeshBusinessDays(dhaka(2026, 12, 11), 1)), {
    year: 2026, month: 12, day: 13,
  });
  assert.deepEqual(getBangladeshDateParts(addBangladeshBusinessDays(dhaka(2026, 12, 12), 1)), {
    year: 2026, month: 12, day: 13,
  });
  // Saturday + 5 BD = Fri skip, Sat skip counted from Sun: Sun1 Mon2 Tue3 Wed4 Thu5 (17)
  assert.deepEqual(getBangladeshDateParts(addBangladeshBusinessDays(dhaka(2026, 12, 12), 5)), {
    year: 2026, month: 12, day: 17,
  });
});

test("month and year boundaries roll over correctly", () => {
  // Thu Dec 31 2026 + 1 BD = Sun Jan 3 2027 (Fri Jan 1, Sat Jan 2 skipped)
  assert.deepEqual(getBangladeshDateParts(addBangladeshBusinessDays(dhaka(2026, 12, 31), 1)), {
    year: 2027, month: 1, day: 3,
  });
  // Tue Dec 29 2026 + 5 BD = Tue Jan 5 2027 (Wed30, Thu31, skip Fri/Sat, Sun3, Mon4, Tue5)
  assert.deepEqual(getBangladeshDateParts(addBangladeshBusinessDays(dhaka(2026, 12, 29), 5)), {
    year: 2027, month: 1, day: 5,
  });
});

test("Dhaka calendar date wins near UTC midnight", () => {
  // 2026-12-11T19:30Z is already Dec 12 (Saturday) in Dhaka (01:30 local).
  const instant = new Date("2026-12-11T19:30:00.000Z");
  assert.deepEqual(getBangladeshDateParts(instant), { year: 2026, month: 12, day: 12 });
  assert.equal(isBangladeshBusinessDay(instant), false);

  // 2026-12-12T17:59Z is still Dec 12 in Dhaka (23:59 local, Saturday);
  // 18:00Z flips to Sunday Dec 13 in Dhaka.
  assert.deepEqual(getBangladeshDateParts(new Date("2026-12-12T17:59:00.000Z")), {
    year: 2026, month: 12, day: 12,
  });
  assert.deepEqual(getBangladeshDateParts(new Date("2026-12-12T18:00:00.000Z")), {
    year: 2026, month: 12, day: 13,
  });
  assert.equal(isBangladeshBusinessDay(new Date("2026-12-12T18:00:00.000Z")), true);
});

test("bangladeshMidnightUtc returns 18:00Z on the previous UTC day", () => {
  const midnight = bangladeshMidnightUtc({ year: 2027, month: 1, day: 3 });
  assert.equal(midnight.toISOString(), "2027-01-02T18:00:00.000Z");
});

test("business days between counts landed working days only", () => {
  const thursday = dhaka(2026, 12, 10);
  assert.equal(bangladeshBusinessDaysBetween(thursday, dhaka(2026, 12, 17)), 5);
  assert.equal(bangladeshBusinessDaysBetween(thursday, dhaka(2026, 12, 11)), 0); // Fri
  assert.equal(bangladeshBusinessDaysBetween(thursday, dhaka(2026, 12, 13)), 1); // Sun
  assert.equal(bangladeshBusinessDaysBetween(thursday, thursday), 0);
  assert.equal(bangladeshBusinessDaysBetween(dhaka(2026, 12, 17), thursday), 0);
});

test("isBangladeshDue compares Dhaka calendar dates", () => {
  const due = addBangladeshBusinessDays(dhaka(2026, 12, 10), 5); // Thu Dec 17 Dhaka
  assert.equal(isBangladeshDue(due, dhaka(2026, 12, 16, 23, 30)), false);
  assert.equal(isBangladeshDue(due, dhaka(2026, 12, 17, 0, 30)), true);
  // Dec 16 18:30Z is already Dec 17 00:30 in Dhaka.
  assert.equal(isBangladeshDue(due, new Date("2026-12-16T18:30:00.000Z")), true);
});

test("adding zero business days returns Dhaka midnight of the anchor date", () => {
  const due = addBangladeshBusinessDays(dhaka(2026, 12, 10, 15, 45), 0);
  assert.deepEqual(getBangladeshDateParts(due), { year: 2026, month: 12, day: 10 });
  assert.equal(due.toISOString(), "2026-12-09T18:00:00.000Z");
});
