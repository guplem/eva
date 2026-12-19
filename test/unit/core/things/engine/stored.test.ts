import { describe, expect, test } from "bun:test";
import {
  thingFromMap,
  thingFromStored,
  thingsUserFromMap,
  weekScheduleFromMap,
} from "../../../../../src/core/things/engine/stored.ts";
import { duration, type ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// The answers of the original, checked with its mapper (dart_mappable 4.6.1).
describe("the stored form reads plain values as the original's mapper", () => {
  test("a null duration takes the default of the field, like a missing one", () => {
    expect(thingFromMap({ groupId: "g", durationMax: null }).durationMax).toBe(duration({ minutes: 5 }));
    expect(thingFromMap({ groupId: "g", durationMin: null }).durationMin).toBe(0);
  });

  test("an integer rounds half away from zero, and a text holds a number", () => {
    expect(thingFromMap({ groupId: "g", repetitions: 2.5 }).repetitions).toBe(3);
    expect(thingFromMap({ groupId: "g", wait: -1.5 }).wait).toBe(-2);
    expect(thingFromMap({ groupId: "g", repetitions: " 4 " }).repetitions).toBe(4);
    expect(
      thingsUserFromMap({ daysUntilAutomaticDeletionOfFinalizedThings: 2.5 })
        .daysUntilAutomaticDeletionOfFinalizedThings,
    ).toBe(3);
  });

  test("a number reads as a text, and a text that is not a number fails", () => {
    expect(thingFromMap({ groupId: "g", name: 5 }).name).toBe("5");
    expect(thingFromMap({ groupId: "g", importance: "0.5" }).importance).toBe(0.5);
    expect(() => thingFromMap({ groupId: "g", repetitions: "four" })).toThrow();
    expect(() => thingFromMap({ groupId: "g", name: ["a"] })).toThrow();
  });

  test("a number follows Dart's grammar: hexadecimal only for an integer, and never -0 or NaN in one", () => {
    expect(Object.is(thingFromMap({ groupId: "g", wait: -0.2 }).wait, 0)).toBe(true);
    expect(Object.is(thingFromMap({ groupId: "g", durationMin: -0.5 }).durationMin, 0)).toBe(true);
    expect(thingFromMap({ groupId: "g", repetitions: "-0x10" }).repetitions).toBe(-16);
    expect(() => thingFromMap({ groupId: "g", importance: "0x10" })).toThrow();
    expect(() => thingFromMap({ groupId: "g", repetitions: "0b11" })).toThrow();
    expect(() => thingFromMap({ groupId: "g", repetitions: "NaN" })).toThrow();
    expect(thingFromMap({ groupId: "g", importance: "-NaN" }).importance).toBeNaN();
  });

  test("the legacy fields keep the strict types of the original", () => {
    expect(() => thingFromStored({ priority: "0.5" }, "t1", "g")).toThrow();
    expect(() => thingFromStored({ completionDate: 20240101 }, "t1", "g")).toThrow();
  });

  test("a boolean is a number other than 0, or the text true", () => {
    const entry = weekScheduleFromMap({
      timeFrame: { start: "09:00", end: "10:00" },
      monday: 1,
      tuesday: "true",
      wednesday: 0,
      id: "w",
    });
    expect([entry.monday, entry.tuesday, entry.wednesday]).toEqual([true, true, false]);
    expect(thingsUserFromMap({ startSessionWithShortTask: 0 }).startSessionWithShortTask).toBe(false);
  });

  test("a date stored as a number of milliseconds rounds half away from zero", () => {
    expect(thingFromMap({ groupId: "g", startDate: -1.5 }).startDate?.toStoredText()).toBe("1969-12-31T23:59:59.998Z");
  });

  test("a date text with no offset reads as UTC, as Eva works in no zone of a machine", () => {
    expect(thingFromMap({ groupId: "g", startDate: "2026-01-05 10:30" }).startDate?.toStoredText()).toBe(
      "2026-01-05T10:30:00.000Z",
    );
  });

  test("only the legacy single completion takes the date reader of the caller", () => {
    const readAnHourLate = (text: string): ZonedDate =>
      thingFromMap({ groupId: "g", startDate: text }).startDate?.add(duration({ hours: 1 })) ?? fail();
    const thing = thingFromStored(
      { completionDates: ["2026-01-05T10:00:00.000Z"], completionDate: "2026-01-05T10:00:00.000Z" },
      "t1",
      "g",
      readAnHourLate,
    );
    expect(thing.completionDates.map((date) => date.toStoredText())).toEqual([
      "2026-01-05T10:00:00.000Z",
      "2026-01-05T11:00:00.000Z",
    ]);
  });
});

function fail(): never {
  throw new Error("No date.");
}
