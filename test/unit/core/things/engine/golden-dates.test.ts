import { describe, test } from "bun:test";
import { DayTime } from "../../../../../src/core/things/engine/schedule.ts";
import type { WeekSchedule, WeeklySchedule } from "../../../../../src/core/things/engine/schedule.ts";
import {
  weeklyScheduleFromMap,
  weeklyScheduleToMap,
  weekScheduleFromMap,
} from "../../../../../src/core/things/engine/stored.ts";
import { zoneOffsetMinutes } from "../../../../../src/core/things/engine/zoned-date.ts";
import { encodeDate, expectEveryCase, inputDate, loadCases } from "./golden-support.ts";

const days = (entry: WeekSchedule): string =>
  [entry.monday, entry.tuesday, entry.wednesday, entry.thursday, entry.friday, entry.saturday, entry.sunday]
    .map((day) => (day ? "1" : "0"))
    .join("");

describe("the golden cases of dates, from the Dart original", () => {
  test("the zone data of Bun gives the offsets of the zone data of the original around each clock change", () => {
    expectEveryCase(loadCases("zones"), (testCase) => {
      const at = (testCase["at"] as number) * 1000;
      const zone = testCase["zone"] as string;
      return { before: zoneOffsetMinutes(zone, at - 1000), after: zoneOffsetMinutes(zone, at) };
    });
  });

  test("atSameZone and the date helpers give the answers of the original", () => {
    expectEveryCase(loadCases("dates"), (testCase) => {
      const zone = testCase["zone"] as string;
      const date = inputDate(testCase["date"], zone);
      if (testCase["fn"] === "atSameZone") {
        const [year = 0, month, day, hour, minute, second, millisecond, microsecond] = testCase["fields"] as number[];
        return encodeDate(date.atSameZone(year, month, day, hour, minute, second, millisecond, microsecond));
      }
      const other = inputDate(testCase["other"], zone);
      const copy = testCase["copy"] as { day: number | null; hour: number | null; minute: number | null };
      const firstWeekday = (testCase["firstWeekday"] as number | null) ?? undefined;
      return {
        copyWithSameZone: encodeDate(
          date.copyWithSameZone({
            ...(copy.day === null ? {} : { day: copy.day }),
            ...(copy.hour === null ? {} : { hour: copy.hour }),
            ...(copy.minute === null ? {} : { minute: copy.minute }),
            second: 0,
          }),
        ),
        firstMomentOfWeek: encodeDate(date.firstMomentOfWeek(firstWeekday)),
        lastMomentOfWeek: encodeDate(date.lastMomentOfWeek(firstWeekday)),
        isSameDay: date.isSameDay(other),
        isSameWeek: date.isSameWeek(other),
        isSameMonth: date.isSameMonth(other),
        isSameYear: date.isSameYear(other),
        isLeapYear: date.isLeapYear,
        daysInMonth: date.daysInMonth,
        daysInYear: date.daysInYear,
        weekday: date.weekday,
        dayTimeAsDateTime: encodeDate(DayTime.parse(testCase["dayTime"] as string).asDateTime(date)),
      };
    });
  });

  test("the weekly schedules give the answers of the original", () => {
    expectEveryCase(loadCases("weekly-schedules"), (testCase) => {
      if (testCase["fn"] === "weeklyScheduleChanges") {
        const fresh = (): WeeklySchedule => weeklyScheduleFromMap(testCase["schedule"]);
        const start = fresh();
        const afterAdd = fresh();
        afterAdd.add(weekScheduleFromMap(testCase["added"]));
        const afterUpdate = fresh();
        afterUpdate.update(weekScheduleFromMap(testCase["updated"]));
        const afterRemove = fresh();
        afterRemove.remove(testCase["removed"] as string);
        return {
          add: weeklyScheduleToMap(afterAdd),
          update: weeklyScheduleToMap(afterUpdate),
          remove: weeklyScheduleToMap(afterRemove),
          copyEquals: start.copy().equals(start),
        };
      }
      const zone = testCase["zone"] as string;
      const date = inputDate(testCase["date"], zone);
      const schedule = weeklyScheduleFromMap(testCase["schedule"]);
      return {
        isDateIncluded: schedule.isDateIncluded(date),
        isNullOrEmpty: schedule.isNullOrEmpty,
        length: schedule.length,
        getNextDateIncluded: encodeDate(schedule.getNextDateIncluded(date)),
        getNextStartDate: encodeDate(schedule.getNextStartDate(date)),
        getNextEndOfScheduleAfterDate: encodeDate(schedule.getNextEndOfScheduleAfterDate(date)),
        entries: (schedule.list ?? []).map((entry) => ({
          isDayIncluded: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((day) => entry.isDayIncluded(day)),
          isDayOfDateIncluded: entry.isDayOfDateIncluded(date),
          getNextDateIncluded: encodeDate(entry.getNextDateIncluded(date)),
          getNextStartDate: encodeDate(entry.getNextStartDate(date)),
          getNextEndDate: encodeDate(entry.getNextEndDate(date)),
          isInRange: entry.timeFrame.isInRange(date),
          isBeforeStart: entry.timeFrame.isBeforeStart(date),
          isAfterStart: entry.timeFrame.isAfterStart(date),
          isBeforeEnd: entry.timeFrame.isBeforeEnd(date),
          isAfterEnd: entry.timeFrame.isAfterEnd(date),
          duration: entry.timeFrame.duration,
          switched: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((day) => days(entry.getWithSwitchedDay(day))),
        })),
      };
    });
  });
});
