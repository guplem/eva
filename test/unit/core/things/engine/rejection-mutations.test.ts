import { describe, expect, test } from "bun:test";
import { FrequencyData } from "../../../../../src/core/things/engine/models.ts";
import {
  frequencyChange,
  rejectionChanges,
  rejectionFrequencyMeansDone,
} from "../../../../../src/core/things/engine/mutations.ts";
import { type StoredMap } from "../../../../../src/core/things/engine/stored.ts";
import { Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ThingsUser } from "../../../../../src/core/things/engine/user.ts";
import { ZonedDate, duration } from "../../../../../src/core/things/engine/zoned-date.ts";

const now = ZonedDate.of("UTC", 2026, 11, 29, 10);
const nowStored = "2026-11-29T10:00:00.000Z";
const thing = new Thing({
  id: "t1",
  groupId: "g1",
  name: "Drive to the shop",
  importance: 1 / 3,
  durationMin: duration({ minutes: 10 }),
  durationMax: duration({ minutes: 40 }),
  needs: ["n1"],
});
const user = new ThingsUser({
  id: "u1",
  sessionDuration: duration({ minutes: 60 }),
  minimumImportanceRequired: 0,
  unmetNeeds: new Map([["g1", ["n0"]]]),
});

const changes = (edited: Thing, of: ThingsUser = user): StoredMap => rejectionChanges(of, thing, edited, now);

test("no change to the Thing changes nothing of the person", () => {
  expect(changes(thing)).toEqual({});
});

test("a new Need of the Thing is marked as unmet for the person, like the rejection page", () => {
  expect(changes(thing.copyWith({ needs: ["n1", "n2"] }))).toEqual({ unmetGroupNeeds: { g1: ["n0", "n2"] } });
});

test("new durations shorten a longer session to the new expected duration, and restart it", () => {
  const shorter = thing.copyWith({ durationMin: duration({ minutes: 5 }), durationMax: duration({ minutes: 20 }) });
  expect(changes(shorter)).toEqual({ sessionDuration: shorter.expectedDuration, sessionStart: nowStored });
  // A session that is already shorter stays.
  expect(
    changes(
      shorter,
      new ThingsUser({
        id: "u1",
        sessionDuration: duration({ minutes: 5 }),
        unmetNeeds: new Map([["g1", ["n0"]]]),
      }),
    ),
  ).toEqual({});
  // The rejection page also sets a session when there is none.
  expect(Object.keys(changes(shorter, new ThingsUser({ id: "u1" })))).toEqual(["sessionDuration", "sessionStart"]);
});

test("a higher importance raises the minimum importance to it; a lower one does not", () => {
  expect(changes(thing.copyWith({ importance: 1 }))).toEqual({ minimumImportanceRequired: 1 });
  expect(
    changes(
      thing.copyWith({ importance: 0 }),
      new ThingsUser({
        id: "u1",
        sessionDuration: duration({ minutes: 60 }),
        minimumImportanceRequired: 0.5,
        unmetNeeds: new Map([["g1", ["n0"]]]),
      }),
    ),
  ).toEqual({});
});

describe('ThingMutations.rejectionFrequencyMeansDone, the rejection page\'s "too often" reason', () => {
  test("a frequency that repeats means the Thing was done now and comes back after its wait", () => {
    expect(rejectionFrequencyMeansDone(new FrequencyData(1, "week"))).toBe(true);
    expect(rejectionFrequencyMeansDone(new FrequencyData(3, "total"))).toBe(true);
  });

  test("a frequency that does not repeat, or no frequency, records nothing", () => {
    expect(rejectionFrequencyMeansDone(new FrequencyData(1, "total"))).toBe(false);
    expect(rejectionFrequencyMeansDone(new FrequencyData(1, "anyTime"))).toBe(false);
    expect(rejectionFrequencyMeansDone(null)).toBe(false);
  });
});

test("a frequency change built from the editor's data keeps the Thing's finish date (the rejection page's fix)", () => {
  const withDeadline = thing.copyWith({ finishDate: ZonedDate.of("UTC", 2026, 12, 31) });
  const from = withDeadline.frequency;
  const edited = new FrequencyData(2, "week", from.wait, from.waitUnit, from.finishDate);
  expect(frequencyChange(edited, now)["finishDate"]).toBe("2026-12-31T00:00:00.000Z");
});
