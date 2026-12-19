import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  enumOf,
  finishedStatusValues,
  groupAvoidanceTypeValues,
  timePeriodValues,
  type FinishedStatus,
  type GroupAvoidanceType,
  type TimePeriod,
} from "../../../../../src/core/things/engine/models.ts";
import { DayTime, DayTimeFrame, WeekSchedule, WeeklySchedule } from "../../../../../src/core/things/engine/schedule.ts";
import {
  dependencyFromMap,
  dependencyToMap,
  thingFromMap,
  thingsUserFromMap,
  thingToMap,
  userFieldsToMap,
} from "../../../../../src/core/things/engine/stored.ts";
import { Dependency, Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ThingsUser } from "../../../../../src/core/things/engine/user.ts";
import { duration, ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// Pins the stored JSON form of the models. The fixture holds the exact stored output of the app before the models
// moved into the Dart package. Its user documents keep only the session fields, which are the ones that Eva reads.
// Each test builds the model from plain decoded JSON and checks that it writes the same JSON back.
const fixtures = JSON.parse(
  readFileSync(join(import.meta.dir, "../../../../fixtures/things-stored-documents.json"), "utf8"),
) as Record<string, Record<string, unknown>>;

const fixture = (name: string): Record<string, unknown> => {
  const found = fixtures[name];
  if (found === undefined) throw new Error(`No fixture ${name}`);
  return found;
};

const d = ZonedDate.of("UTC", 2024, 3, 5, 6, 7, 8, 9);

describe("Thing", () => {
  test("writes the stored form of a Thing with every field set", () => {
    const thing = new Thing({
      id: "t1",
      creationId: "c1",
      groupId: "g1",
      name: "N",
      description: "D",
      completionDates: [d, d.add(duration({ days: 1 }))],
      deletionDate: d,
      startDate: d,
      finishDate: d,
      weeklySchedule: new WeeklySchedule([
        new WeekSchedule(
          new DayTimeFrame(new DayTime(8, 5), new DayTime(17, 30)),
          { monday: true, sunday: true },
          "w1",
        ),
      ]),
      importance: 0.5,
      needs: ["n1"],
      lastRejection: d,
      durationMin: duration({ minutes: 3 }),
      durationMax: duration({ minutes: 9 }),
      repetitions: 2,
      repetitionsUnit: "week",
      wait: 1,
      waitUnit: "hour",
      dependencies: [new Dependency("t0", "g0", "temporallyFinished", "t1")],
      lastUpdateOfDependants: d,
      updateDate: d,
    });
    expect(thingToMap(thing)).toEqual(fixture("thing_full") as never);
  });

  test("writes the stored form of a Thing with default values", () => {
    expect(thingToMap(new Thing({ groupId: "g1" }))).toEqual(fixture("thing_defaults") as never);
  });

  test("reads the stored form back to an equal JSON", () => {
    for (const name of ["thing_full", "thing_defaults"]) {
      expect(thingToMap(thingFromMap(fixture(name)))).toEqual(fixture(name) as never);
    }
  });
});

describe("user", () => {
  test("writes the stored form of a user with every field set", () => {
    const user = new ThingsUser({
      id: "u1",
      activeThing: "t1",
      activeThingGroup: "g1",
      sessionStart: d,
      activeThingSetDate: d,
      sessionDuration: duration({ minutes: 45 }),
      avoidedGroups: ["g2"],
      unmetNeeds: new Map([["g1", ["n1"]]]),
      groupAvoidanceType: "avoid",
      minimumImportanceRequired: 0.3,
      startSessionWithShortTask: false,
    });
    expect(userFieldsToMap(user)).toEqual(fixture("user_full") as never);
  });

  test("writes the stored form of a user with default values", () => {
    expect(userFieldsToMap(new ThingsUser())).toEqual(fixture("user_defaults") as never);
  });

  test("reads the stored form back to an equal JSON", () => {
    for (const name of ["user_full", "user_defaults"]) {
      expect(userFieldsToMap(thingsUserFromMap(fixture(name)))).toEqual(fixture(name) as never);
    }
  });
});

// Older documents lack the keys of later fields. The minimal fixtures hold only the keys that the path and an early
// version wrote. Each missing key must decode to the constructor default.
describe("Documents without later keys", () => {
  test("a minimal Thing decodes every missing key to its default", () => {
    const thing = thingFromMap(fixture("thing_minimal"));
    expect(thingToMap(thing)).toEqual(thingToMap(new Thing({ id: "t1", groupId: "g1", name: "Old Thing" })));
    expect(thing.creationId).toBe("");
    expect(thing.completionDates).toEqual([]);
    expect(thing.importance).toBe(2 / 3);
    expect(thing.needs).toEqual([]);
    expect(thing.durationMin).toBe(0);
    expect(thing.durationMax).toBe(duration({ minutes: 5 }));
    expect(thing.repetitions).toBe(1);
    expect(thing.repetitionsUnit).toBe("total");
    expect(thing.wait).toBe(0);
    expect(thing.waitUnit).toBe("day");
    expect(thing.dependencies).toEqual([]);
    expect(thing.weeklySchedule).toBeNull();
    expect(thing.deletionDate).toBeNull();
  });

  test("a minimal user decodes every missing key to its default", () => {
    const user = thingsUserFromMap(fixture("user_minimal"));
    expect(userFieldsToMap(user)).toEqual(userFieldsToMap(new ThingsUser({ id: "u1" })));
    expect(user.sessionDuration).toBeNull();
    expect(user.avoidedGroups).toEqual([]);
    expect(user.unmetNeeds.size).toBe(0);
    expect(user.groupAvoidanceType).toBe("deprioritize");
    expect(user.minimumImportanceRequired).toBe(0.0);
    expect(user.startSessionWithShortTask).toBe(true);
    expect(user.daysUntilAutomaticDeletionOfFinalizedThings).toBe(7);
    expect(user.daysUntilPermanentDeletionOfDeletedThings).toBe(30);
  });
});

describe("Dates", () => {
  test("a stored UTC text decodes to a UTC date and writes the same text back", () => {
    const thing = thingFromMap({ groupId: "g", startDate: "2024-03-05T06:07:08.009Z" });
    expect(thing.startDate?.equals(d)).toBe(true);
    expect(thing.startDate?.zone).toBe("UTC");
    expect(thingToMap(thing)["startDate"]).toBe("2024-03-05T06:07:08.009Z");
  });

  test("a date in a named zone is written as UTC text with a Z", () => {
    const local = ZonedDate.of("Europe/Madrid", 2024, 3, 5, 6, 7, 8, 9);
    const stored = thingToMap(new Thing({ groupId: "g", startDate: local }))["startDate"] as string;
    expect(stored).toBe("2024-03-05T05:07:08.009Z");
    expect(stored.endsWith("Z")).toBe(true);
    expect(thingFromMap({ groupId: "g", startDate: stored }).startDate?.isAtSameMomentAs(local)).toBe(true);
  });
});

describe("Enum values", () => {
  test("TimePeriod stores every value as its integer", () => {
    const stored: Record<TimePeriod, number> = {
      minute: 0,
      hour: 1,
      day: 2,
      week: 3,
      month: 4,
      year: 5,
      total: -1,
      anyTime: -2,
    };
    expect(timePeriodValues).toEqual(stored);
    for (const [value, number] of Object.entries(stored) as [TimePeriod, number][]) {
      expect(thingToMap(new Thing({ groupId: "g", repetitionsUnit: value }))["repetitionsUnit"]).toBe(number);
      expect(enumOf<TimePeriod>(timePeriodValues, number, "TimePeriod")).toBe(value);
    }
  });

  test("GroupAvoidanceType stores every value as its integer", () => {
    const stored: Record<GroupAvoidanceType, number> = { deprioritize: 0, avoid: 1, completelyAvoid: 2 };
    expect(groupAvoidanceTypeValues).toEqual(stored);
    for (const [value, number] of Object.entries(stored) as [GroupAvoidanceType, number][]) {
      expect(userFieldsToMap(new ThingsUser({ groupAvoidanceType: value }))["groupAvoidanceType"]).toBe(number);
      expect(thingsUserFromMap({ groupAvoidanceType: number }).groupAvoidanceType).toBe(value);
    }
  });

  test("FinishedStatus stores every value as its integer", () => {
    const stored: Record<FinishedStatus, number> = { fullyFinished: 0, temporallyFinished: 1 };
    expect(finishedStatusValues).toEqual(stored);
    for (const [value, number] of Object.entries(stored) as [FinishedStatus, number][]) {
      const map = dependencyToMap(new Dependency("t", "g", value));
      expect(map["completionCriteria"]).toBe(number);
      expect(dependencyFromMap(map).completionCriteria).toBe(value);
    }
  });
});
