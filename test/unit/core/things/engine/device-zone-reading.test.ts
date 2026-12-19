import { describe, expect, test } from "bun:test";
import { thingFromStored, thingToMap } from "../../../../../src/core/things/engine/stored.ts";
import { ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// The withDates part of the original's device_zone_reading_test.dart. The rest of that file tests the plain local
// date of a device, which the copy does not have: Eva passes every date in the person's zone.
describe("withDates", () => {
  const stored = "2026-01-01T12:00:00.000Z";
  const dateFields = [
    "deletionDate",
    "startDate",
    "finishDate",
    "lastRejection",
    "lastUpdateOfDependants",
    "updateDate",
  ];

  test("converts every date field of a Thing", () => {
    const thing = thingFromStored(
      { completionDates: [stored], ...Object.fromEntries(dateFields.map((field) => [field, stored])) },
      "t1",
      "g1",
    );
    const marker = ZonedDate.of("Europe/Madrid", 1999, 9, 9);

    const converted = thing.withDates(() => marker);

    expect(converted.completionDates).toEqual([marker]);
    for (const field of dateFields) expect(converted[field as "startDate"]).toBe(marker);
  });

  test("keeps the moment and the stored text of each date when the client moves it to the person's zone", () => {
    const thing = thingFromStored({ completionDates: ["2026-01-13T23:30:00.000Z"], startDate: stored }, "t1", "g1");

    const local = thing.withDates((date) => date.inZone("Europe/Madrid"));

    expect(local.completionDates[0]?.zone).toBe("Europe/Madrid");
    expect(local.startDate?.zone).toBe("Europe/Madrid");
    expect(local.completionDates[0]?.microsecondsSinceEpoch).toBe(thing.completionDates[0]?.microsecondsSinceEpoch);
    expect(thingToMap(local)).toEqual(thingToMap(thing));
  });
});
