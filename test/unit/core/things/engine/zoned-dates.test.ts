import { describe, expect, test } from "bun:test";
import type { TimePeriod } from "../../../../../src/core/things/engine/models.ts";
import { DayTime, DayTimeFrame, WeeklySchedule, WeekSchedule } from "../../../../../src/core/things/engine/schedule.ts";
import { Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// The CLI passes every date in the zone of the person, never in the zone of the machine. These tests use
// Europe/Madrid (UTC+1 in winter, UTC+2 in summer). 2026-01-05 is a Monday.
const inMadrid = (year: number, month: number, day: number, hour = 0, minute = 0): ZonedDate =>
  ZonedDate.of("Europe/Madrid", year, month, day, hour, minute);

function expectMadrid(actual: ZonedDate | null, expected: ZonedDate): void {
  expect(actual?.zone).toBe("Europe/Madrid");
  expect(actual?.isAtSameMomentAs(expected), `${String(actual)} is not ${expected.toString()}`).toBe(true);
}

const nineToFive = new DayTimeFrame(new DayTime(9, 0), new DayTime(17, 0));

describe("calendar fields in the zone of the date", () => {
  test("atSameZone builds the date in the zone of a zoned date", () => {
    expectMadrid(inMadrid(2026, 1, 5, 18).atSameZone(2026, 1, 6, 9), inMadrid(2026, 1, 6, 9));
  });

  test("atSameZone keeps the wall-clock time across a daylight-saving change", () => {
    // Madrid moves from UTC+1 to UTC+2 on 2026-03-29.
    expectMadrid(inMadrid(2026, 3, 28, 10).atSameZone(2026, 3, 29, 10), inMadrid(2026, 3, 29, 10));
  });

  test("atSameZone moves a local time that does not exist forward, like the DateTime constructor", () => {
    // 02:30 does not exist in Madrid on 2026-03-29: the clocks jump from 02:00 to 03:00.
    expectMadrid(inMadrid(2026, 3, 28, 10).atSameZone(2026, 3, 29, 2, 30), inMadrid(2026, 3, 29, 3, 30));
  });

  test("copyWithSameZone changes the fields in the zone of a zoned date", () => {
    expectMadrid(inMadrid(2026, 1, 5, 18, 45).copyWithSameZone({ hour: 0, minute: 0 }), inMadrid(2026, 1, 5));
  });

  // Skipped: "a plain DateTime gives the results of before, so the app does not change". The copy has no plain
  // local-date path.
});

describe("weekly schedules in the zone of the date", () => {
  const mondayToFriday = WeekSchedule.weekdays(nineToFive);

  test("a window of 09:00-17:00 includes 09:30 Madrid time and excludes 17:30 Madrid time", () => {
    const schedule = new WeeklySchedule([mondayToFriday]);
    expect(schedule.isDateIncluded(inMadrid(2026, 1, 5, 9, 30))).toBe(true);
    expect(schedule.isDateIncluded(inMadrid(2026, 1, 5, 17, 30))).toBe(false);
  });

  test("the next start is 09:00 Madrid time", () => {
    expectMadrid(mondayToFriday.getNextStartDate(inMadrid(2026, 1, 5, 8)), inMadrid(2026, 1, 5, 9));
    expectMadrid(mondayToFriday.getNextEndDate(inMadrid(2026, 1, 5, 8)), inMadrid(2026, 1, 5, 17));
  });

  test("the next included moment is 09:00 Madrid time on the next weekday", () => {
    expectMadrid(mondayToFriday.getNextDateIncluded(inMadrid(2026, 1, 9, 18)), inMadrid(2026, 1, 12, 9));
  });
});

describe("repetition periods in the zone of the date", () => {
  const daily = (completions: ZonedDate[], unit: TimePeriod = "day"): Thing =>
    new Thing({
      id: "t1",
      groupId: "g1",
      name: "Water the plants",
      repetitions: 1,
      repetitionsUnit: unit,
      completionDates: completions,
    });

  test("a completion at 00:30 Madrid time counts for that Madrid day, and the Thing comes back at the next Madrid midnight", () => {
    const thing = daily([inMadrid(2026, 1, 6, 0, 30)]);
    const now = inMadrid(2026, 1, 6, 8);
    expect(thing.hasBeenCompletedAllTheTimesItShouldHaveBeenCompletedInTheTimeFrameOfTheGivenDate(now)).toBe(true);
    expectMadrid(thing.nextExecutionDate(now), inMadrid(2026, 1, 7));
  });

  test("a weekly repetition starts again on Monday 00:00 Madrid time", () => {
    // Sunday 23:30 in Madrid is still the old week; Monday 00:30 is the new one.
    const thing = daily([inMadrid(2026, 1, 11, 23, 30)], "week");
    expect(
      thing.hasBeenCompletedAllTheTimesItShouldHaveBeenCompletedInTheTimeFrameOfTheGivenDate(
        inMadrid(2026, 1, 11, 23, 45),
      ),
    ).toBe(true);
    expect(
      thing.hasBeenCompletedAllTheTimesItShouldHaveBeenCompletedInTheTimeFrameOfTheGivenDate(
        inMadrid(2026, 1, 12, 0, 30),
      ),
    ).toBe(false);
    expectMadrid(thing.nextExecutionDate(inMadrid(2026, 1, 11, 23, 45)), inMadrid(2026, 1, 12));
  });

  test("a yearly repetition starts again on 1 January 00:00 Madrid time", () => {
    const thing = daily([inMadrid(2026, 1, 5, 10)], "year");
    expectMadrid(thing.nextExecutionDate(inMadrid(2026, 6, 1)), inMadrid(2027, 1, 1));
  });

  test("a wait of one day keeps the Madrid time of day across a daylight-saving change", () => {
    const thing = new Thing({
      id: "t1",
      groupId: "g1",
      name: "Stretch",
      repetitionsUnit: "anyTime",
      wait: 1,
      waitUnit: "day",
      completionDates: [inMadrid(2026, 3, 28, 10)],
    });
    const last = thing.lastCompletionDate;
    expect(last).not.toBeNull();
    expectMadrid(thing.nextExecutionDateAfterWaitPeriod(last!), inMadrid(2026, 3, 29, 10));
  });
});

// Madrid moves to summer time on Sunday 2026-03-29 (a day of 23 hours) and back on Sunday 2026-10-25 (25 hours).
// Stepping by 24-hour multiples lands on the wrong calendar day around those nights, so the core steps calendar days.
describe("calendar days across a daylight-saving change, in a zoned date", () => {
  const repeating = (completion: ZonedDate, unit: TimePeriod): Thing =>
    new Thing({
      id: "t1",
      groupId: "g1",
      name: "Stretch",
      repetitions: 1,
      repetitionsUnit: unit,
      completionDates: [completion],
    });

  test("a daily repetition done late on the night before a 23-hour day comes back on that day, not a day later", () => {
    const done = inMadrid(2026, 3, 28, 23, 30);
    expectMadrid(repeating(done, "day").nextExecutionDate(done), inMadrid(2026, 3, 29));
  });

  test("a daily repetition done early on a 25-hour day comes back on the next day, not on the same day", () => {
    const done = inMadrid(2026, 10, 25, 0, 30);
    expectMadrid(repeating(done, "day").nextExecutionDate(done), inMadrid(2026, 10, 26));
  });

  test("a weekly repetition done early on the Saturday before a 25-hour Sunday comes back on Monday", () => {
    const done = inMadrid(2026, 10, 24, 0, 30);
    expectMadrid(repeating(done, "week").nextExecutionDate(done), inMadrid(2026, 10, 26));
  });

  test("a monthly repetition comes back on the first day of the next month", () => {
    const done = inMadrid(2026, 3, 28, 23, 30);
    expectMadrid(repeating(done, "month").nextExecutionDate(done), inMadrid(2026, 4, 1));
  });

  const sundays = new WeekSchedule(nineToFive, { sunday: true });

  test("the next included moment of a Sunday window, seen late on Saturday, is that Sunday", () => {
    expectMadrid(sundays.getNextDateIncluded(inMadrid(2026, 3, 28, 23, 30)), inMadrid(2026, 3, 29, 9));
  });

  test("the next start and end of a Sunday window keep their wall-clock times across the change", () => {
    expectMadrid(sundays.getNextStartDate(inMadrid(2026, 3, 28, 10)), inMadrid(2026, 3, 29, 9));
    expectMadrid(sundays.getNextEndDate(inMadrid(2026, 10, 24, 10)), inMadrid(2026, 10, 25, 17));
  });
});

// The Dart original runs these cases with plain dates, in the zone of the machine, on a machine with clock changes.
// The copy has no plain dates, so they run in Europe/Madrid, the zone of that machine.
describe("calendar days across a daylight-saving change, in a plain date (the app)", () => {
  const local = (...parts: [number, number, number, number?, number?]): ZonedDate =>
    ZonedDate.of("Europe/Madrid", ...parts);
  const repeating = (completion: ZonedDate, unit: TimePeriod): Thing =>
    new Thing({
      id: "t1",
      groupId: "g1",
      name: "Stretch",
      repetitions: 1,
      repetitionsUnit: unit,
      completionDates: [completion],
    });
  const sundays = new WeekSchedule(nineToFive, { sunday: true });
  const expectLocal = (actual: ZonedDate | null, expected: ZonedDate): void => {
    expect(actual?.equals(expected), `${String(actual)} is not ${expected.toString()}`).toBe(true);
  };

  test("daily and weekly repetitions come back at the next calendar day or Monday, in both directions", () => {
    const spring = local(2026, 3, 28, 23, 30);
    const autumn = local(2026, 10, 25, 0, 30);
    const autumnSaturday = local(2026, 10, 24, 0, 30);
    expectLocal(repeating(spring, "day").nextExecutionDate(spring), local(2026, 3, 29));
    expectLocal(repeating(autumn, "day").nextExecutionDate(autumn), local(2026, 10, 26));
    expectLocal(repeating(autumnSaturday, "week").nextExecutionDate(autumnSaturday), local(2026, 10, 26));
  });

  test("a Sunday window keeps its wall-clock times, in both directions", () => {
    expectLocal(sundays.getNextDateIncluded(local(2026, 3, 28, 23, 30)), local(2026, 3, 29, 9));
    expectLocal(sundays.getNextStartDate(local(2026, 3, 28, 10)), local(2026, 3, 29, 9));
    expectLocal(sundays.getNextEndDate(local(2026, 10, 24, 10)), local(2026, 10, 25, 17));
  });
});
