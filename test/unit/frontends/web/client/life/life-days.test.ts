import { describe, expect, test } from "bun:test";
import type { PartialDay } from "../../../../../../src/shared/case-rules.ts";
import {
  ageWords,
  dayAfter,
  dayState,
  dayWords,
  deadlineWording,
  dueWording,
  lengthWords,
  monthsBetween,
  todayOf,
} from "../../../../../../src/frontends/web/client/life/life-days.ts";

const now = new Date(2026, 10, 11, 12, 0);
const day = (year: number, month: number | null = null, dayOfMonth: number | null = null): PartialDay => ({
  year,
  month,
  day: dayOfMonth,
});

describe("dayWords", () => {
  test("reads a day, a month and a year, and keeps any other text", () => {
    expect(dayWords("2026-06-01")).toBe("1 Jun 2026");
    expect(dayWords("2024-09")).toBe("Sep 2024");
    expect(dayWords("2024")).toBe("2024");
    expect(dayWords("2026-02-30")).toBe("2026-02-30");
    expect(dayWords("soon")).toBe("soon");
  });
});

describe("dayState", () => {
  test("a passed step still waits, and a passed deadline is lost", () => {
    expect(dayState("2026-11-09", now, dueWording)).toMatchObject({
      words: "Overdue by 2 days",
      tone: "warn",
      overdue: true,
    });
    expect(dayState("2026-11-09", now, deadlineWording)).toMatchObject({ words: "Deadline passed", tone: "failed" });
  });

  test("a deadline is near up to 14 days away", () => {
    expect(dayState("2026-11-25", now, deadlineWording)).toMatchObject({ words: "Deadline in 14 days", tone: "warn" });
    expect(dayState("2026-11-26", now, deadlineWording)).toMatchObject({ words: "Deadline 26 Nov 2026", tone: "idle" });
  });

  test("a near day counts the days, a far day gives its date, and a month alone never passes", () => {
    expect(dayState("2026-11-11", now, dueWording)?.words).toBe("Due today");
    expect(dayState("2026-11-12", now, dueWording)?.words).toBe("Due tomorrow");
    expect(dayState("2026-11-18", now, dueWording)?.words).toBe("Due in 7 days");
    expect(dayState("2026-11-19", now, dueWording)).toMatchObject({ words: "Due 19 Nov 2026", tone: "idle" });
    expect(dayState("2025-01", now, dueWording)).toMatchObject({ words: "Due Jan 2025", overdue: false });
    expect(dayState("", now, dueWording)).toBeNull();
  });
});

describe("lengths of time", () => {
  test("monthsBetween counts whole months", () => {
    expect(monthsBetween(day(2026, 1, 15), day(2026, 3, 14))).toBe(1);
    expect(monthsBetween(day(2026, 1, 15), day(2026, 3, 15))).toBe(2);
    expect(monthsBetween(day(2024), day(2026))).toBe(24);
  });

  test("ageWords is exact with whole days, and says about with a year alone", () => {
    const today = todayOf(now);
    expect(today).toEqual(day(2026, 11, 11));
    expect(ageWords(day(2020, 11, 11), today, false)).toBe("6 years old");
    expect(ageWords(day(2026, 6, 1), today, false)).toBe("5 months old");
    expect(ageWords(day(2026, 11, 1), today, false)).toBe("Under a month old");
    expect(ageWords(day(2020), today, false)).toBe("About 6 years old");
    expect(ageWords(day(2026), today, false)).toBe("Born in 2026");
    expect(ageWords(day(2012, 1, 1), today, true)).toBe("Lived 14 years");
    expect(ageWords(day(2027), today, false)).toBeNull();
    expect(ageWords(day(2027, 1, 1), today, false)).toBeNull();
  });

  test("lengthWords leaves out an empty part", () => {
    expect([0, 4, 12, 27].map(lengthWords)).toEqual(["Under a month", "4 months", "1 year", "2 years 3 months"]);
  });

  test("dayAfter goes past the whole month or year that a date names", () => {
    expect(dayAfter(day(2025))).toEqual(day(2026, 1, 1));
    expect(dayAfter(day(2025, 6))).toEqual(day(2025, 7, 1));
    expect(dayAfter(day(2025, 12))).toEqual(day(2026, 1, 1));
    expect(dayAfter(day(2024, 2, 29))).toEqual(day(2024, 3, 1));
  });
});
