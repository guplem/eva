import { describe, expect, test } from "bun:test";
import { ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

const utc = (...parts: [number, number, number, number?, number?, number?, number?, number?]): ZonedDate =>
  ZonedDate.of("UTC", ...parts);

// 2024-01-01 is a Monday, so the week of Wednesday 2024-01-03 runs from
// Monday 2024-01-01 00:00:00.000000 to Sunday 2024-01-07 23:59:59.999999.
describe("isSameWeek", () => {
  test("exact first moment of the week is inside the week", () => {
    expect(utc(2024, 1, 3).isSameWeek(utc(2024, 1, 1))).toBe(true);
  });

  test("last moment of the week is inside the week", () => {
    expect(utc(2024, 1, 3).isSameWeek(utc(2024, 1, 7, 23, 59, 59, 999, 999))).toBe(true);
  });

  test("mid-week date is inside the week", () => {
    expect(utc(2024, 1, 3).isSameWeek(utc(2024, 1, 5, 12))).toBe(true);
  });

  test("last moment of the previous week is outside the week", () => {
    expect(utc(2024, 1, 3).isSameWeek(utc(2023, 12, 31, 23, 59, 59, 999, 999))).toBe(false);
  });

  test("first moment of the next week is outside the week", () => {
    expect(utc(2024, 1, 3).isSameWeek(utc(2024, 1, 8))).toBe(false);
  });

  test("same instant is inside the week", () => {
    expect(utc(2024, 1, 3, 10).isSameWeek(utc(2024, 1, 3, 10))).toBe(true);
  });
});
