import { describe, expect, test } from "bun:test";
import { DayTime, DayTimeFrame, WeekSchedule, WeeklySchedule } from "../../../../../src/core/things/engine/schedule.ts";
import { ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

const frame = new DayTimeFrame(new DayTime(9, 0), new DayTime(17, 0));
const days = (entry: WeekSchedule): boolean[] => [1, 2, 3, 4, 5, 6, 7].map((day) => entry.isDayIncluded(day));
// 2026-01-05 is a Monday.
const mondayNoon = ZonedDate.of("Europe/Madrid", 2026, 1, 5, 12);

describe("the shortcuts of a week schedule", () => {
  test("each shortcut includes its days and keeps the id that it gets", () => {
    expect(days(WeekSchedule.onlyDay(frame, 3))).toEqual([false, false, true, false, false, false, false]);
    expect(days(WeekSchedule.allDays(frame))).toEqual([true, true, true, true, true, true, true]);
    expect(days(WeekSchedule.noDays(frame))).toEqual([false, false, false, false, false, false, false]);
    expect(days(WeekSchedule.weekends(frame))).toEqual([false, false, false, false, false, true, true]);
    expect(WeekSchedule.weekdays(frame, "w1").id).toBe("w1");
  });

  test("the excluded checks are the opposite of the included checks", () => {
    const weekends = WeekSchedule.weekends(frame);
    expect(weekends.isDayExcluded(1)).toBe(true);
    expect(weekends.isDayOfDateExcluded(mondayNoon)).toBe(true);
    const schedule = new WeeklySchedule([weekends]);
    expect(schedule.isDateExcluded(mondayNoon)).toBe(true);
    expect(schedule.isNotEmpty).toBe(true);
    expect(new WeeklySchedule().isNotEmpty).toBe(false);
  });

  test("a list that is missing ignores a remove and an update", () => {
    const schedule = new WeeklySchedule();
    schedule.remove("w1");
    schedule.update(WeekSchedule.allDays(frame, "w1"));
    expect(schedule.list).toBeNull();
  });
});
