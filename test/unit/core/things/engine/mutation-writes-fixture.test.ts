import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { FrequencyData } from "../../../../../src/core/things/engine/models.ts";
import {
  complete,
  dependenciesChange,
  durations,
  edit,
  avoidedGroups,
  frequencyChange,
  groupAvoidanceType,
  importance,
  minimumImportanceRequired,
  needsChange,
  reject,
  removeCompletion,
  scheduleChange,
  sessionDuration,
  setActiveThing,
  softDeleteSwitch,
  startSessionWithShortTask,
  unmetNeeds,
  withDependencyOn,
} from "../../../../../src/core/things/engine/mutations.ts";
import { DayTime, DayTimeFrame, WeekSchedule, WeeklySchedule } from "../../../../../src/core/things/engine/schedule.ts";
import { Dependency, Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ThingsUser } from "../../../../../src/core/things/engine/user.ts";
import { ZonedDate, duration } from "../../../../../src/core/things/engine/zoned-date.ts";

// The fixture is the output of the Dart original, so this test proves that the copy writes the same fields.
// The Group writes of the original are not in the copy: Eva has no groups.
test("things-mutation-writes.json matches the output of the core mutations", () => {
  const utc = (year: number, month = 1, day = 1): ZonedDate => ZonedDate.of("UTC", year, month, day);
  const now = ZonedDate.of("UTC", 2026, 11, 27, 10);
  const thing = new Thing({
    id: "t1",
    groupId: "g1",
    name: "Thing",
    description: "Old",
    completionDates: [utc(2026, 1, 1)],
    startDate: utc(2026, 1, 1),
  });
  const required = new Thing({ id: "t2", groupId: "g2" });

  const thingWrites = {
    "ThingMutations.complete": complete(thing, now, now),
    "ThingMutations.removeCompletion": removeCompletion(thing, utc(2026, 1, 1), now),
    "ThingMutations.reject": reject(now),
    "ThingMutations.softDeleteSwitch (delete)": softDeleteSwitch(thing, now),
    "ThingMutations.softDeleteSwitch (restore)": softDeleteSwitch(thing.copyWith({ deletionDate: now }), now),
    "ThingMutations.importance (whole)": importance(1, now),
    "ThingMutations.importance (fraction)": importance(0.25, now),
    "ThingMutations.durations": durations(duration({ minutes: 5 }), duration({ hours: 2 }), now),
    "ThingMutations.dependenciesChange (app's dependenciesChange)": dependenciesChange(
      [new Dependency("t2", "g2", "temporallyFinished", "t1")],
      now,
    ),
    "ThingMutations.needsChange (app's needsChange)": needsChange(["n1"], now),
    "ThingMutations.edit (CLI edit, dependencies and Needs)": edit(
      thing,
      thing.copyWith({ dependencies: withDependencyOn(thing, required), needs: ["n1"] }),
      now,
    ),
    "ThingMutations.edit (CLI edit, clears dates)": edit(
      thing,
      thing.copyWith({ name: "New", description: "", importance: 0, startDate: null }),
      now,
    ),
    "ThingMutations.frequencyChange (app's frequencyChange)": frequencyChange(
      new FrequencyData(3, "week", 1, "day", utc(2026, 12, 31)),
      now,
    ),
    "ThingMutations.scheduleChange (app's scheduleChange)": scheduleChange(
      utc(2026, 12, 1),
      new WeeklySchedule([
        new WeekSchedule(new DayTimeFrame(new DayTime(9, 0), new DayTime(17, 0)), { monday: true }, "w1"),
      ]),
      now,
    ),
    "ThingMutations.scheduleChange (removes the schedule)": scheduleChange(null, null, now),
    "ThingMutations.edit (CLI edit, frequency and weekly schedule)": edit(
      thing,
      thing.copyWith({
        repetitions: 2,
        repetitionsUnit: "day",
        weeklySchedule: new WeeklySchedule([
          new WeekSchedule(new DayTimeFrame(new DayTime(18, 0), new DayTime(20, 30)), { saturday: true }, "w2"),
        ]),
        dependencies: withDependencyOn(thing, required, "fullyFinished"),
      }),
      now,
    ),
  };
  const userWrites = {
    "UserMutations.setActiveThing (set)": setActiveThing(new ThingsUser({ id: "u1" }), thing, false, now),
    "UserMutations.setActiveThing (clear)": setActiveThing(new ThingsUser({ id: "u1" }), null, false, now),
    "UserMutations.sessionDuration": sessionDuration(duration({ minutes: 90 }), now),
    "UserMutations.sessionDuration (ends the session)": sessionDuration(0, now),
    "UserMutations.avoidedGroups": avoidedGroups(["g1", "g2"]),
    "UserMutations.groupAvoidanceType": groupAvoidanceType("completelyAvoid"),
    "UserMutations.unmetNeeds": unmetNeeds(new Map([["g1", ["n1"]]])),
    "UserMutations.unmetNeeds (none)": unmetNeeds(new Map()),
    "UserMutations.minimumImportanceRequired": minimumImportanceRequired(1 / 3),
    "UserMutations.startSessionWithShortTask": startSessionWithShortTask(false),
  };

  const fixture = JSON.parse(
    readFileSync(new URL("../../../../fixtures/things-mutation-writes.json", import.meta.url), "utf8"),
  ) as { thing: unknown; user: unknown };
  // The JSON round trip drops nothing: every value is a stored value.
  expect(JSON.parse(JSON.stringify(thingWrites))).toEqual(fixture.thing);
  expect(JSON.parse(JSON.stringify(userWrites))).toEqual(fixture.user);
});
