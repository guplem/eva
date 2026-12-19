import { describe, expect, test } from "bun:test";
import {
  dateToFileText,
  durationToFileText,
  enumName,
  enumValue,
  importanceToFile,
  parseFileDate,
  parseFileDuration,
  parseImportance,
  timePeriods,
} from "../../../../src/core/things/thing-values.ts";
import { duration, parseStoredDate, ZonedDate } from "../../../../src/core/things/engine/zoned-date.ts";

const zone = "Europe/Madrid";

describe("dates of the header", () => {
  test("a date shows in its own zone, with its offset", () => {
    expect(dateToFileText(ZonedDate.of(zone, 2026, 12, 20, 9))).toBe("2026-12-20T09:00:00+01:00");
    expect(dateToFileText(ZonedDate.of(zone, 2026, 7, 1, 9, 30))).toBe("2026-07-01T09:30:00+02:00");
    expect(dateToFileText(ZonedDate.of("America/New_York", 2026, 1, 2, 3))).toBe("2026-01-02T03:00:00-05:00");
  });

  test("the fraction of a second shows only when it is not zero, and the moment stays exact", () => {
    const withMilliseconds = ZonedDate.of(zone, 2026, 3, 4, 5, 6, 7, 89);
    expect(dateToFileText(withMilliseconds)).toBe("2026-03-04T05:06:07.089+01:00");
    const withMicroseconds = ZonedDate.of(zone, 2026, 3, 4, 5, 6, 7, 89, 12);
    expect(dateToFileText(withMicroseconds)).toBe("2026-03-04T05:06:07.089012+01:00");
    for (const date of [withMilliseconds, withMicroseconds])
      expect(parseFileDate(dateToFileText(date), zone).equals(date)).toBe(true);
  });

  test("a zone whose offset is not whole minutes writes the UTC form", () => {
    const old = ZonedDate.of(zone, 1890, 1, 1, 12);
    const text = dateToFileText(old);
    expect(text.endsWith("Z")).toBe(true);
    expect(parseFileDate(text, zone).equals(old)).toBe(true);
  });

  test("a text with an offset names one moment, read in the person's zone", () => {
    const date = parseFileDate("2026-12-20T08:00:00Z", zone);
    expect(date.zone).toBe(zone);
    expect(date.hour).toBe(9);
    expect(parseFileDate("2026-12-20T10:00+02:00", zone).hour).toBe(9);
  });

  test("a text with no offset is a time in the person's zone, and a day is its start", () => {
    const time = parseFileDate("2026-12-20 09:15", zone);
    expect([time.hour, time.minute, time.zone]).toEqual([9, 15, zone]);
    const day = parseFileDate("2026-12-20", zone);
    expect(day.equals(ZonedDate.of(zone, 2026, 12, 20))).toBe(true);
  });

  test("a number is milliseconds since 1970, as the original stores it", () => {
    expect(parseFileDate(0, zone).equals(parseStoredDate("1970-01-01T00:00:00Z").inZone(zone))).toBe(true);
  });

  test("a wrong date says what is wrong", () => {
    expect(() => parseFileDate("tomorrow", zone)).toThrow("is not a date");
    expect(() => parseFileDate("2026-02-30", zone)).toThrow("is not a real date");
    expect(() => parseFileDate("2026-13-01", zone)).toThrow("is not a real date");
    expect(() => parseFileDate(null, zone)).toThrow("is not a date");
  });
});

describe("durations of the header", () => {
  test("a duration writes its units, largest first", () => {
    expect(durationToFileText(0)).toBe("0m");
    expect(durationToFileText(duration({ minutes: 5 }))).toBe("5m");
    expect(durationToFileText(duration({ hours: 1, minutes: 30 }))).toBe("1h 30m");
    expect(durationToFileText(duration({ days: 2, seconds: 1 }) + 1500)).toBe("2d 1s 1ms 500us");
    expect(durationToFileText(-duration({ minutes: 2 }))).toBe("-2m");
  });

  test("a text with units reads back exactly", () => {
    for (const span of [0, 1, 999, duration({ minutes: 45 }), duration({ days: 3, hours: 4, seconds: 5 }) + 6])
      expect(parseFileDuration(durationToFileText(span))).toBe(span);
    expect(parseFileDuration("1.5h")).toBe(duration({ minutes: 90 }));
    expect(parseFileDuration("90 s")).toBe(duration({ seconds: 90 }));
    expect(parseFileDuration("3µs")).toBe(3);
  });

  test("a bare number or a wrong text is refused", () => {
    expect(() => parseFileDuration(15)).toThrow("is not a duration");
    expect(() => parseFileDuration("15")).toThrow("is not a duration");
    expect(() => parseFileDuration("an hour")).toThrow("is not a duration");
    expect(() => parseFileDuration("1h tomorrow")).toThrow("is not a duration");
    expect(() => parseFileDuration("")).toThrow("is not a duration");
  });
});

describe("enums and importance", () => {
  test("an enum reads by name or by its stored integer, and writes its name", () => {
    expect(enumValue(timePeriods, "week", "waitUnit")).toBe(3);
    expect(enumValue(timePeriods, -1, "waitUnit")).toBe(-1);
    expect(() => enumValue(timePeriods, "fortnight", "waitUnit")).toThrow("waitUnit must be one of");
    expect(enumName(timePeriods, 2)).toBe("day");
    expect(enumName(timePeriods, 99)).toBe(99);
  });

  test("importance reads a level name or a number, and writes the name of an exact level", () => {
    expect(parseImportance("mandatory")).toBe(2 / 3);
    expect(parseImportance(0.4)).toBe(0.4);
    expect(parseImportance(" 0.5 ")).toBe(0.5);
    expect(() => parseImportance("high")).toThrow("importance must be");
    expect(() => parseImportance(" ")).toThrow("importance is empty");
    expect(importanceToFile(2 / 3)).toBe("mandatory");
    expect(importanceToFile(1)).toBe("critical");
    expect(importanceToFile(0.4)).toBe(0.4);
  });
});

describe("values out of range", () => {
  test("a date that the calendar does not have is refused", () => {
    expect(() => parseFileDate("2026-02-29", zone)).toThrow("is not a real date");
    expect(parseFileDate("2028-02-29", zone).day).toBe(29);
    expect(() => parseFileDate("2026-12-20T09:00:99", zone)).toThrow("is not a real date");
    expect(() => parseFileDate("2026-12-20T09:00:00+99:99", zone)).toThrow("is not a real date");
    expect(() => parseFileDate("2026-12-00", zone)).toThrow("is not a real date");
  });

  test("a negative duration reads back", () => {
    expect(parseFileDuration(durationToFileText(-5_000_000))).toBe(-5_000_000);
  });

  test("importance out of 0 to 1, and names of object methods, are refused", () => {
    expect(() => parseImportance(5)).toThrow("importance must be");
    expect(() => parseImportance(-1)).toThrow("importance must be");
    expect(() => parseImportance("constructor")).toThrow("importance must be");
    expect(() => enumValue(timePeriods, "toString", "waitUnit")).toThrow("waitUnit must be one of");
  });
});

test("a day with an offset but no time is refused with a clear reason", () => {
  expect(() => parseFileDate("2026-12-31Z", zone)).toThrow("is not a date such as");
  expect(parseFileDate("2026-12-31T00:00Z", zone).day).toBe(31);
});
