import { describe, expect, test } from "bun:test";
import { importanceLevels } from "../../../../../src/core/things/engine/models.ts";
import { reject } from "../../../../../src/core/things/engine/mutations.ts";
import {
  thingFromMap,
  thingFromStored,
  thingsUserFromMap,
  thingToMap,
} from "../../../../../src/core/things/engine/stored.ts";
import { Thing } from "../../../../../src/core/things/engine/thing.ts";
import { duration, parseStoredDate, ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

describe("thingFromStored", () => {
  test("adds the id and the group id, which Firestore keeps in the path", () => {
    const thing = thingFromStored({ name: "Read", documentType: "Thing" }, "t1", "g1");
    expect(thing.id).toBe("t1");
    expect(thing.groupId).toBe("g1");
    expect(thing.name).toBe("Read");
  });

  test("reads the legacy priority field as the importance, like the app always did", () => {
    const thing = thingFromStored({ priority: 0.9, importance: 0.2 }, "t1", "g1");
    expect(thing.importance).toBe(0.9);
  });

  test("reads a whole legacy priority that the web SDK stored as an integer", () => {
    // JSON has one number type, so the int-versus-double check of the original has nothing to check here.
    const thing = thingFromStored({ priority: 1 }, "t1", "g1");
    expect(thing.importance).toBe(1.0);
  });

  test("adds the legacy single completionDate to the completion dates once", () => {
    const added = thingFromStored(
      { completionDate: "2024-03-05T06:07:08.009Z", completionDates: ["2024-03-01T00:00:00.000Z"] },
      "t1",
      "g1",
    );
    expect(added.completionDates.map((date) => date.toStoredText())).toEqual([
      "2024-03-01T00:00:00.000Z",
      "2024-03-05T06:07:08.009Z",
    ]);

    const kept = thingFromStored(
      { completionDate: "2024-03-05T06:07:08.009Z", completionDates: ["2024-03-05T06:07:08.009Z"] },
      "t1",
      "g1",
    );
    expect(kept.completionDates).toHaveLength(1);
  });

  test("reads a legacy completionDate with parseDate, so a client can read a date without an offset in its own zone", () => {
    const thing = thingFromStored(
      { completionDate: "2024-03-05T06:07:08", completionDates: [] },
      "t1",
      "g1",
      // Like the CLI: the wall-clock time in a zone of UTC+1, as a UTC instant.
      (text) => parseStoredDate(`${text}Z`).subtract(duration({ hours: 1 })),
    );
    expect(thing.completionDates.map((date) => date.toStoredText())).toEqual(["2024-03-05T05:07:08.000Z"]);
  });
});

describe("whole numbers in double fields", () => {
  // The web SDK stores a whole double (for example 1.0) as an integer, so the mappers must read an int as a double.
  test("Thing reads an integer importance as a double", () => {
    const thing = thingFromStored({ importance: 1 }, "t1", "g1");
    expect(thing.importance).toBe(1.0);
    expect(thingToMap(thing)["importance"]).toBe(1.0);
  });

  test("user reads an integer minimum importance as a double", () => {
    const user = thingsUserFromMap({ id: "u1", minimumImportanceRequired: 0 });
    expect(user.minimumImportanceRequired).toBe(0.0);
  });

  test("a stored map reads back into a Thing with the same importance", () => {
    expect(thingFromMap({ groupId: "g", importance: 1 }).importance).toBe(importanceLevels.critical);
  });
});

describe("stored dates", () => {
  // The app and the CLI pass dates in different zones; both must store the same text for the same instant.
  test("the same instant in two zones stores the same UTC text with Z", () => {
    const utc = ZonedDate.of("UTC", 2026, 1, 1, 12, 0, 0, 5);
    const madrid = utc.inZone("Europe/Madrid");
    expect(new Thing({ groupId: "g", updateDate: madrid }).updateDate?.toStoredText()).toBe("2026-01-01T12:00:00.005Z");
    expect(thingToMap(new Thing({ groupId: "g", updateDate: madrid }))["updateDate"]).toBe("2026-01-01T12:00:00.005Z");
    expect(thingToMap(new Thing({ groupId: "g", updateDate: utc }))["updateDate"]).toBe("2026-01-01T12:00:00.005Z");
    expect(reject(madrid)["lastRejection"]).toBe("2026-01-01T12:00:00.005Z");
  });
});
