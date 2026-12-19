import { describe, expect, test } from "bun:test";
import { FrequencyData } from "../../../../../src/core/things/engine/models.ts";
import {
  avoidedGroups,
  frequencyChange,
  groupAvoidanceType,
  edit,
  minimumImportanceRequired,
  scheduleChange,
  sessionDuration,
  startSessionWithShortTask,
  unmetNeeds,
  unmetNeedsForGroup,
  withDependencyCriterion,
  withDependencyOn,
} from "../../../../../src/core/things/engine/mutations.ts";
import { DayTime, DayTimeFrame, WeekSchedule, WeeklySchedule } from "../../../../../src/core/things/engine/schedule.ts";
import { Dependency, Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ThingsUser } from "../../../../../src/core/things/engine/user.ts";
import { ZonedDate, duration } from "../../../../../src/core/things/engine/zoned-date.ts";

const utc = (year: number, month = 1, day = 1, hour = 0): ZonedDate => ZonedDate.of("UTC", year, month, day, hour);
const now = utc(2026, 11, 29, 10);
const nowStored = "2026-11-29T10:00:00.000Z";

describe("ThingMutations.frequencyChange", () => {
  test("writes the four frequency fields and finishDate together, like the app's frequencyChange", () => {
    expect(frequencyChange(new FrequencyData(3, "week", 1, "day", utc(2026, 12, 31)), now)).toEqual({
      repetitionsUnit: 3,
      waitUnit: 2,
      repetitions: 3,
      wait: 1,
      finishDate: "2026-12-31T00:00:00.000Z",
      updateDate: nowStored,
    });
  });

  test("writes a null finishDate when the frequency has none", () => {
    const fields = frequencyChange(new FrequencyData(), now);
    expect("finishDate" in fields).toBe(true);
    expect(fields["finishDate"]).toBeNull();
  });
});

test("ThingMutations.scheduleChange writes startDate and weeklySchedule together, like the app's scheduleChange", () => {
  const schedule = new WeeklySchedule([
    new WeekSchedule(
      new DayTimeFrame(new DayTime(9, 0), new DayTime(17, 30)),
      { monday: true, tuesday: true, wednesday: true, thursday: true, friday: true },
      "w1",
    ),
  ]);
  expect(scheduleChange(utc(2026, 12, 1), schedule, now)).toEqual({
    startDate: "2026-12-01T00:00:00.000Z",
    weeklySchedule: {
      list: [
        {
          id: "w1",
          timeFrame: { start: "09:00", end: "17:30" },
          monday: true,
          tuesday: true,
          wednesday: true,
          thursday: true,
          friday: true,
          saturday: false,
          sunday: false,
        },
      ],
    },
    updateDate: nowStored,
  });
  expect(scheduleChange(null, null, now)).toEqual({ startDate: null, weeklySchedule: null, updateDate: nowStored });
});

describe("ThingMutations.edit and the frequency", () => {
  const thing = new Thing({ id: "t1", groupId: "g1", name: "Run", repetitions: 2, repetitionsUnit: "week" });

  test("a change of one frequency field writes all four and finishDate, like the app's frequencyChange", () => {
    expect(edit(thing, thing.copyWith({ wait: 3 }), now)).toEqual({
      repetitions: 2,
      repetitionsUnit: 3,
      wait: 3,
      waitUnit: 2,
      finishDate: null,
      updateDate: nowStored,
    });
  });

  test("a new finish date writes the frequency fields too", () => {
    const fields = edit(thing, thing.copyWith({ finishDate: utc(2027) }), now);
    expect(Object.keys(fields).sort()).toEqual(
      ["repetitions", "repetitionsUnit", "wait", "waitUnit", "finishDate", "updateDate"].sort(),
    );
    expect(fields["finishDate"]).toBe("2027-01-01T00:00:00.000Z");
  });

  test("a change of another field writes no frequency field", () => {
    expect(Object.keys(edit(thing, thing.copyWith({ name: "Walk" }), now)).sort()).toEqual(["name", "updateDate"]);
  });
});

describe("dependency rules", () => {
  const thing = new Thing({ id: "t1", groupId: "g1", name: "Step 2" });
  const required = new Thing({ id: "t0", groupId: "g2", name: "Step 1" });

  test("withDependencyOn can require that the other Thing is fully finished", () => {
    expect(withDependencyOn(thing, required, "fullyFinished")).toEqual([
      new Dependency("t0", "g2", "fullyFinished", "t1"),
    ]);
  });

  test("withDependencyCriterion changes the rule of the dependency on that Thing and keeps the others", () => {
    const other = new Dependency("t9", "g1", "temporallyFinished", "t1");
    const withTwo = thing.copyWith({
      dependencies: [Dependency.ofThing(required, "temporallyFinished", "t1"), other],
    });
    expect(withDependencyCriterion(withTwo, { thingId: "t0", groupId: "g2" }, "fullyFinished")).toEqual([
      new Dependency("t0", "g2", "fullyFinished", "t1"),
      other,
    ]);
  });
});

describe("UserMutations of the session settings, like the app's UserRepository", () => {
  test("sessionDuration writes the duration and starts the session now", () => {
    expect(sessionDuration(duration({ minutes: 90 }), now)).toEqual({
      sessionDuration: duration({ minutes: 90 }),
      sessionStart: nowStored,
    });
  });

  test("avoidedGroups, groupAvoidanceType, minimumImportanceRequired and startSessionWithShortTask write one field each", () => {
    expect(avoidedGroups(["g1"])).toEqual({ avoidedGroups: ["g1"] });
    expect(groupAvoidanceType("completelyAvoid")).toEqual({ groupAvoidanceType: 2 });
    expect(minimumImportanceRequired(1 / 3)).toEqual({ minimumImportanceRequired: 1 / 3 });
    expect(startSessionWithShortTask(false)).toEqual({ startSessionWithShortTask: false });
  });

  test("unmetNeeds writes the whole map under its stored key", () => {
    expect(unmetNeeds(new Map([["g1", ["n1"]]]))).toEqual({ unmetGroupNeeds: { g1: ["n1"] } });
  });

  test("unmetNeedsForGroup replaces the unmet Needs of one group, and drops the group when none are left", () => {
    const user = new ThingsUser({
      id: "u1",
      unmetNeeds: new Map([
        ["g1", ["n1"]],
        ["g2", ["n2"]],
      ]),
    });
    expect(unmetNeedsForGroup(user, "g1", ["n3"])).toEqual(
      new Map([
        ["g1", ["n3"]],
        ["g2", ["n2"]],
      ]),
    );
    expect(unmetNeedsForGroup(user, "g2", [])).toEqual(new Map([["g1", ["n1"]]]));
  });
});
