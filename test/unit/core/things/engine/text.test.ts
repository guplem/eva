import { describe, expect, test } from "bun:test";
import { DayTime } from "../../../../../src/core/things/engine/schedule.ts";
import { capitalizeFirstLetter, trimToNull } from "../../../../../src/core/things/engine/text.ts";
import { ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// The answers of the original, checked with the Dart SDK.
describe("text as the original writes and reads it", () => {
  test("a first letter whose capital needs more letters stays as it is", () => {
    expect(capitalizeFirstLetter("ßtraße")).toBe("ßtraße");
    expect(capitalizeFirstLetter("ﬁx")).toBe("ﬁx");
    expect(capitalizeFirstLetter("été")).toBe("Été");
  });

  test("a trim also removes the next-line character", () => {
    expect(trimToNull("\u0085 name \u0085")).toBe("name");
    expect(trimToNull("\u0085")).toBeNull();
  });

  test("a time of day reads a sign, spaces and hexadecimal digits, as Dart's int.parse", () => {
    expect(DayTime.parse(" 0x8:+05").toStringFormatted).toBe("08:05");
    expect(() => DayTime.parse("8h:05")).toThrow();
  });

  test("a year before year 1 has four digits, and a year past 9999 has six with a sign", () => {
    expect(ZonedDate.of("UTC", -1).toStoredText()).toBe("-0001-01-01T00:00:00.000Z");
    expect(ZonedDate.of("UTC", 10000).toStoredText()).toBe("+010000-01-01T00:00:00.000Z");
  });
});
