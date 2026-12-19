import { describe, expect, test } from "bun:test";
import {
  DayTime,
  DayTimeFrame,
  WeeklySchedule,
  WeekSchedule,
  type WeekDays,
} from "../../../../../src/core/things/engine/schedule.ts";
import { ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// The dates are in UTC: the Dart original uses plain dates, and the copy always works in a named zone.
const at = (year: number, month: number, day: number, hour: number, minute = 0): ZonedDate =>
  ZonedDate.of("UTC", year, month, day, hour, minute);

const week = (startHour: number, endHour: number, days: Partial<WeekDays>): WeekSchedule =>
  new WeekSchedule(new DayTimeFrame(new DayTime(startHour, 0), new DayTime(endHour, 0)), days);

const expectDate = (actual: ZonedDate, expected: ZonedDate): void => {
  expect(actual.equals(expected), `${actual.toString()} is not ${expected.toString()}`).toBe(true);
};

describe("Single (Week) Schedule", () => {
  describe("Next Start", () => {
    const schedule = week(10, 12, { monday: true, tuesday: true });

    test("Getting next start date from before day schedule", () => {
      // Monday 09:30 gives Monday 10:00.
      expectDate(schedule.getNextStartDate(at(2023, 10, 16, 9, 30)), at(2023, 10, 16, 10));
    });

    test("Getting next start date from during day schedule", () => {
      // Monday 11:30 gives Tuesday 10:00.
      expectDate(schedule.getNextStartDate(at(2023, 10, 16, 11, 30)), at(2023, 10, 17, 10));
    });

    test("Getting next start date from after day schedule", () => {
      // Monday 12:30 gives Tuesday 10:00.
      expectDate(schedule.getNextStartDate(at(2023, 10, 16, 12, 30)), at(2023, 10, 17, 10));
    });

    test("Getting next start date from after day schedule (at end of week)", () => {
      // Tuesday 12:30 gives Monday 10:00 of the next week.
      expectDate(schedule.getNextStartDate(at(2023, 10, 17, 12, 30)), at(2023, 10, 23, 10));
    });
  });

  describe("Next included", () => {
    const schedule = week(10, 15, { monday: true, wednesday: true });

    test("Getting next included date from before day schedule", () => {
      // Tuesday 09:00 gives Wednesday 10:00.
      expectDate(schedule.getNextDateIncluded(at(2023, 10, 17, 9)), at(2023, 10, 18, 10));
    });

    test("Getting next included date from before but same day schedule", () => {
      // Wednesday 09:00 gives Wednesday 10:00.
      expectDate(schedule.getNextDateIncluded(at(2023, 10, 18, 9)), at(2023, 10, 18, 10));
    });

    test("Getting next included date from after but same day schedule", () => {
      // Wednesday 18:00 gives Monday 10:00 of the next week.
      expectDate(schedule.getNextDateIncluded(at(2023, 10, 18, 18)), at(2023, 10, 23, 10));
    });

    test("Getting next included date from during day schedule", () => {
      // Wednesday 11:00 is already inside the window.
      expectDate(schedule.getNextDateIncluded(at(2023, 10, 18, 11)), at(2023, 10, 18, 11));
    });
  });

  describe("Next end", () => {
    const schedule = week(10, 12, { monday: true, tuesday: true });

    test("Getting next end date from before day schedule", () => {
      // Monday 09:30 gives Monday 12:00.
      expectDate(schedule.getNextEndDate(at(2023, 10, 16, 9, 30)), at(2023, 10, 16, 12));
    });

    test("Getting next end date from during day schedule", () => {
      // Monday 11:30 gives Monday 12:00.
      expectDate(schedule.getNextEndDate(at(2023, 10, 16, 11, 30)), at(2023, 10, 16, 12));
    });

    test("Getting next end date from after day schedule", () => {
      // Monday 12:30 gives Tuesday 12:00.
      expectDate(schedule.getNextEndDate(at(2023, 10, 16, 12, 30)), at(2023, 10, 17, 12));
    });

    test("Getting next end date from after day schedule (at end of week)", () => {
      // Tuesday 12:30 gives Monday 12:00 of the next week.
      expectDate(schedule.getNextEndDate(at(2023, 10, 17, 12, 30)), at(2023, 10, 23, 12));
    });
  });
});

describe("Weekly Schedule (multiple week schedules)", () => {
  describe("Next Start", () => {
    test("Getting next start date from before day schedule", () => {
      const weekly = new WeeklySchedule([week(10, 15, { monday: true, wednesday: true })]);
      // Monday 09:00 gives Monday 10:00.
      expectDate(weekly.getNextStartDate(at(2023, 10, 16, 9)), at(2023, 10, 16, 10));
    });

    test("Getting next start date from during day schedule", () => {
      const weekly = new WeeklySchedule([
        week(10, 12, { monday: true, wednesday: true }),
        week(11, 13, { tuesday: true }),
      ]);
      // Monday 11:30 gives Tuesday 11:00.
      expectDate(weekly.getNextStartDate(at(2023, 10, 16, 11, 30)), at(2023, 10, 17, 11));
    });

    test("Getting next start date from during day schedule (same day again)", () => {
      const weekly = new WeeklySchedule([
        week(10, 12, { monday: true, wednesday: true }),
        week(15, 17, { monday: true, tuesday: true }),
      ]);
      // Monday 11:00 gives Monday 15:00.
      expectDate(weekly.getNextStartDate(at(2023, 10, 16, 11)), at(2023, 10, 16, 15));
    });

    test("Getting next start date from during day schedule (next day again)", () => {
      const weekly = new WeeklySchedule([
        week(10, 15, { monday: true, wednesday: true }),
        week(11, 17, { monday: true, tuesday: true }),
      ]);
      // Monday 11:30 gives Tuesday 11:00.
      expectDate(weekly.getNextStartDate(at(2023, 10, 16, 11, 30)), at(2023, 10, 17, 11));
    });

    test("Getting next start date from after day schedule (same week)", () => {
      const weekly = new WeeklySchedule([
        week(10, 15, { thursday: true, friday: true }),
        week(11, 12, { saturday: true, sunday: true }),
      ]);
      // Friday 16:00 gives Saturday 11:00.
      expectDate(weekly.getNextStartDate(at(2023, 10, 20, 16)), at(2023, 10, 21, 11));
    });

    test("Getting next start date from after day schedule (next week)", () => {
      const weekly = new WeeklySchedule([
        week(10, 15, { saturday: true, sunday: true }),
        week(11, 12, { monday: true, tuesday: true }),
      ]);
      // Sunday 16:00 gives Monday 11:00.
      expectDate(weekly.getNextStartDate(at(2023, 10, 22, 16)), at(2023, 10, 23, 11));
    });
  });

  describe("Next included", () => {
    const weekly = new WeeklySchedule([week(10, 15, { monday: true, wednesday: true })]);

    test("Getting next included date from before day schedule", () => {
      // Tuesday 09:00 gives Wednesday 10:00.
      expectDate(weekly.getNextDateIncluded(at(2023, 10, 17, 9)), at(2023, 10, 18, 10));
    });

    test("Getting next included date from before but same day schedule", () => {
      // Wednesday 09:00 gives Wednesday 10:00.
      expectDate(weekly.getNextDateIncluded(at(2023, 10, 18, 9)), at(2023, 10, 18, 10));
    });

    test("Getting next included date from after but same day schedule", () => {
      // Wednesday 18:00 gives Monday 10:00 of the next week.
      expectDate(weekly.getNextDateIncluded(at(2023, 10, 18, 18)), at(2023, 10, 23, 10));
    });

    test("Getting next included date from during day schedule", () => {
      // Wednesday 11:00 is already inside the window.
      expectDate(weekly.getNextDateIncluded(at(2023, 10, 18, 11)), at(2023, 10, 18, 11));
    });
  });

  describe("Next End", () => {
    test("Getting next end date from before day schedule", () => {
      const weekly = new WeeklySchedule([week(10, 15, { monday: true, wednesday: true })]);
      // Monday 09:00 gives Monday 15:00.
      expectDate(weekly.getNextEndOfScheduleAfterDate(at(2023, 10, 16, 9)), at(2023, 10, 16, 15));
    });

    test("Getting next end date from during day schedule", () => {
      const weekly = new WeeklySchedule([
        week(10, 12, { monday: true, wednesday: true }),
        week(11, 13, { tuesday: true }),
      ]);
      // Monday 11:30 gives Monday 12:00.
      expectDate(weekly.getNextEndOfScheduleAfterDate(at(2023, 10, 16, 11, 30)), at(2023, 10, 16, 12));
    });

    test("Getting next end date from during day schedule (same day again)", () => {
      const weekly = new WeeklySchedule([
        week(10, 12, { monday: true, wednesday: true }),
        week(15, 17, { monday: true, tuesday: true }),
      ]);
      // Monday 11:00 gives Monday 12:00.
      expectDate(weekly.getNextEndOfScheduleAfterDate(at(2023, 10, 16, 11)), at(2023, 10, 16, 12));
    });

    test("Getting next end date from during day schedule (next day again)", () => {
      const weekly = new WeeklySchedule([
        week(10, 15, { monday: true, wednesday: true }),
        week(11, 17, { monday: true, tuesday: true }),
      ]);
      // Monday 11:30 gives Monday 15:00.
      expectDate(weekly.getNextEndOfScheduleAfterDate(at(2023, 10, 16, 11, 30)), at(2023, 10, 16, 15));
    });

    test("Getting next end date from after day schedule (same week)", () => {
      const weekly = new WeeklySchedule([
        week(10, 15, { thursday: true, friday: true }),
        week(11, 12, { saturday: true, sunday: true }),
      ]);
      // Friday 16:00 gives Saturday 12:00.
      expectDate(weekly.getNextEndOfScheduleAfterDate(at(2023, 10, 20, 16)), at(2023, 10, 21, 12));
    });

    test("Getting next end date from after day schedule (next week)", () => {
      const weekly = new WeeklySchedule([
        week(10, 15, { saturday: true, sunday: true }),
        week(11, 12, { monday: true, tuesday: true }),
      ]);
      // Sunday 16:00 gives Monday 12:00.
      expectDate(weekly.getNextEndOfScheduleAfterDate(at(2023, 10, 22, 16)), at(2023, 10, 23, 12));
    });
  });
});
