import { describe, expect, test } from "bun:test";
import type { GroupAvoidanceType } from "../../../../../src/core/things/engine/models.ts";
import { NeedDefinition, ThingGroup } from "../../../../../src/core/things/engine/models.ts";
import {
  getBest,
  getSchedule,
  getSorted,
  getThingsToDo,
  nextAvailabilityDate,
  validNeedIdsByGroup,
} from "../../../../../src/core/things/engine/prioritization.ts";
import { ThingSet } from "../../../../../src/core/things/engine/thing-set.ts";
import { Thing } from "../../../../../src/core/things/engine/thing.ts";
import { duration, ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// The core prioritization functions with every input explicit. The wrapper of the app fills the user's defaults and
// hides these inputs: the avoided groups, the avoidance type, the minimum importance and the valid Need ids.
const now = ZonedDate.of("UTC", 2000, 10, 10, 10);
let counter = 0;
const id = (): string => `id${String(counter++)}`;
const hour = duration({ hours: 1 });

function best(
  things: Thing[],
  options: {
    avoidedGroups?: string[];
    groupAvoidanceType?: GroupAvoidanceType;
    minimumImportance?: number;
    unmetNeeds?: Map<string, readonly string[]>;
    validNeedIdsByGroup?: Map<string, readonly string[]>;
    preferShortDuration?: boolean;
  } = {},
): Thing | null {
  return getBest({
    allThings: new ThingSet(things),
    date: now,
    availableTime: hour,
    avoidedGroups: options.avoidedGroups ?? [],
    groupAvoidanceType: options.groupAvoidanceType ?? "deprioritize",
    minimumImportance: options.minimumImportance ?? 0,
    unmetNeeds: options.unmetNeeds,
    validNeedIdsByGroup: options.validNeedIdsByGroup ?? new Map(),
    preferShortDuration: options.preferShortDuration ?? false,
  });
}

describe("getBest", () => {
  test("picks the most important Thing", () => {
    const low = new Thing({ id: id(), groupId: "g", importance: 0.3 });
    const high = new Thing({ id: id(), groupId: "g", importance: 0.9 });
    expect(best([low, high])).toBe(high);
  });

  test("returns null when no Thing can be done", () => {
    const done = new Thing({ id: id(), groupId: "g", completionDates: [now.subtract(hour)] });
    expect(best([done])).toBeNull();
  });

  test("skips the Things in avoidSelecting", () => {
    const low = new Thing({ id: id(), groupId: "g", importance: 0.3 });
    const high = new Thing({ id: id(), groupId: "g", importance: 0.9 });
    const result = getBest({
      allThings: new ThingSet([low, high]),
      avoidSelecting: new ThingSet([high]),
      date: now,
      availableTime: hour,
      avoidedGroups: [],
      groupAvoidanceType: "deprioritize",
      minimumImportance: 0,
      validNeedIdsByGroup: new Map(),
    });
    expect(result).toBe(low);
  });

  test("an avoided group with the avoid type loses against a less important Thing", () => {
    const avoided = new Thing({ id: id(), groupId: "avoided", importance: 0.9 });
    const other = new Thing({ id: id(), groupId: "other", importance: 0.3 });
    expect(best([avoided, other], { avoidedGroups: ["avoided"], groupAvoidanceType: "avoid" })).toBe(other);
  });

  test("an avoided group with the completelyAvoid type is never picked", () => {
    const avoided = new Thing({ id: id(), groupId: "avoided", importance: 0.9 });
    expect(best([avoided], { avoidedGroups: ["avoided"], groupAvoidanceType: "completelyAvoid" })).toBeNull();
  });

  test("a Thing below the minimum importance is never picked", () => {
    const low = new Thing({ id: id(), groupId: "g", importance: 0.3 });
    expect(best([low], { minimumImportance: 0.5 })).toBeNull();
  });

  test("an unmet Need blocks a Thing", () => {
    const needy = new Thing({ id: id(), groupId: "g", needs: ["n1"] });
    expect(
      best([needy], {
        unmetNeeds: new Map([["g", ["n1"]]]),
        validNeedIdsByGroup: new Map([["g", ["n1"]]]),
      }),
    ).toBeNull();
  });

  test("an unmet Need that the Group no longer defines (a ghost Need) does not block a Thing", () => {
    const needy = new Thing({ id: id(), groupId: "g", needs: ["ghost"] });
    expect(
      best([needy], {
        unmetNeeds: new Map([["g", ["ghost"]]]),
        validNeedIdsByGroup: new Map([["g", []]]),
      }),
    ).toBe(needy);
  });

  const fiveMinutes = duration({ minutes: 5 });
  const thirtyMinutes = duration({ minutes: 30 });

  test("by default, picks the longer of two otherwise equal Things", () => {
    const short = new Thing({ id: id(), groupId: "g", durationMin: fiveMinutes, durationMax: fiveMinutes });
    const long = new Thing({ id: id(), groupId: "g", durationMin: thirtyMinutes, durationMax: thirtyMinutes });
    expect(best([short, long])).toBe(long);
  });

  test("preferShortDuration picks the shorter of two otherwise equal Things", () => {
    const short = new Thing({ id: id(), groupId: "g", durationMin: fiveMinutes, durationMax: fiveMinutes });
    const long = new Thing({ id: id(), groupId: "g", durationMin: thirtyMinutes, durationMax: thirtyMinutes });
    expect(best([short, long], { preferShortDuration: true })).toBe(short);
  });
});

describe("getThingsToDo", () => {
  test("keeps only the Things that can be done when asked to", () => {
    const ready = new Thing({ id: id(), groupId: "g" });
    const notStartedYet = new Thing({ id: id(), groupId: "g", startDate: now.add(hour) });
    const result = getThingsToDo({
      allThings: new ThingSet([ready, notStartedYet]),
      thingsToFilter: new ThingSet([ready, notStartedYet]),
      date: now,
      endAvailableTime: now.add(hour),
      includeOnlyThoseThatCanBeDoneAtGivenDate: true,
      minimumImportance: 0,
      avoidedGroups: [],
      groupAvoidanceType: "deprioritize",
      validNeedIdsByGroup: new Map(),
    });
    expect([...result]).toEqual([ready]);
  });
});

describe("getSchedule", () => {
  test("orders the session by importance and stops when the time runs out", () => {
    const span = duration({ minutes: 50 });
    const first = new Thing({ id: id(), groupId: "g", importance: 1, durationMin: span, durationMax: span });
    const second = new Thing({ id: id(), groupId: "g", importance: 0.6, durationMin: span, durationMax: span });
    const third = new Thing({ id: id(), groupId: "g", importance: 0.3, durationMin: span, durationMax: span });
    const result = getSchedule({
      thingsToSchedule: new ThingSet([first, second, third]),
      start: now,
      endOfAvailableTime: now.add(duration({ hours: 2 })),
      avoidedGroups: [],
      groupAvoidanceType: "deprioritize",
      minimumImportance: 0,
      validNeedIdsByGroup: new Map(),
    });
    expect(result).toEqual([first, second]);
  });
});

describe("getSorted", () => {
  test("lists every doable Thing from best to worst", () => {
    const low = new Thing({ id: id(), groupId: "g", importance: 0.3 });
    const high = new Thing({ id: id(), groupId: "g", importance: 0.9 });
    const result = getSorted({
      allThings: new ThingSet([low, high]),
      date: now,
      endAvailableTime: now.add(hour),
      avoidedGroups: [],
      groupAvoidanceType: "deprioritize",
      minimumImportance: 0,
      validNeedIdsByGroup: new Map(),
    });
    expect(result).toEqual([high, low]);
  });
});

describe("nextAvailabilityDate", () => {
  test("returns the earliest future execution among the given Things", () => {
    const daily = new Thing({ id: id(), groupId: "g", repetitionsUnit: "day", completionDates: [now.subtract(hour)] });
    const waits = new Thing({
      id: id(),
      groupId: "g",
      repetitionsUnit: "anyTime",
      wait: 2,
      waitUnit: "hour",
      completionDates: [now.subtract(hour)],
    });
    expect(nextAvailabilityDate([daily, waits], now)?.equals(now.add(hour))).toBe(true);
  });

  test("returns null when no Thing has a future execution", () => {
    const once = new Thing({ id: id(), groupId: "g" });
    expect(nextAvailabilityDate([once], now)).toBeNull();
  });
});

describe("validNeedIdsByGroup", () => {
  test("maps each saved Group to the ids of its Needs", () => {
    const saved = new ThingGroup("g1", [new NeedDefinition("A", "n1")]);
    const unsaved = new ThingGroup(null, [new NeedDefinition("B", "n2")]);
    expect(validNeedIdsByGroup([saved, unsaved])).toEqual(new Map([["g1", ["n1"]]]));
  });
});
