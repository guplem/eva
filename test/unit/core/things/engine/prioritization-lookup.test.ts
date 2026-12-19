import { describe, expect, test } from "bun:test";
import { NeedDefinition, ThingGroup } from "../../../../../src/core/things/engine/models.ts";
import {
  getBest,
  getSorted,
  getThingsToDo,
  heldBackByUnmetNeeds,
  pickActiveThing,
} from "../../../../../src/core/things/engine/prioritization.ts";
import { ThingSet } from "../../../../../src/core/things/engine/thing-set.ts";
import { Dependency, Thing, ThingLookup } from "../../../../../src/core/things/engine/thing.ts";
import { ThingsUser } from "../../../../../src/core/things/engine/user.ts";
import { duration, ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// The pick of the next Thing and the list of the Things to do read the dependencies of every Thing (issue #110).
// A lookup walks the whole library, so one call must build one lookup, not one per Thing. The result of a call cannot
// show how many lookups it built, so the cost tests read ThingLookup.buildCount.
const now = ZonedDate.of("UTC", 2000, 10, 10, 10);
const hour = duration({ hours: 1 });
const day = duration({ days: 1 });

const dependencyOn = (thingId: string, groupId: string): Dependency =>
  new Dependency(thingId, groupId, "fullyFinished");

function best(things: ThingSet, options: { avoidSelecting?: ThingSet; lookup?: ThingLookup } = {}): Thing | null {
  return getBest({
    allThings: things,
    lookup: options.lookup,
    avoidSelecting: options.avoidSelecting ?? new ThingSet(),
    date: now,
    availableTime: hour,
    avoidedGroups: [],
    groupAvoidanceType: "deprioritize",
    minimumImportance: 0,
    validNeedIdsByGroup: new Map(),
  });
}

function thingsToDo(things: ThingSet, options: { onlyDoableNow: boolean; lookup?: ThingLookup }): ThingSet {
  return getThingsToDo({
    allThings: things,
    lookup: options.lookup,
    thingsToFilter: new ThingSet(things),
    date: now,
    endAvailableTime: now.add(hour),
    includeOnlyThoseThatCanBeDoneAtGivenDate: options.onlyDoableNow,
    minimumImportance: 0,
    avoidedGroups: [],
    groupAvoidanceType: "deprioritize",
    validNeedIdsByGroup: new Map(),
  });
}

const names = (things: Iterable<Thing>): Set<string | null> => new Set([...things].map((thing) => thing.name));

describe("results on a library with each kind of dependency", () => {
  const free = new Thing({ id: "free", groupId: "g1", name: "Free", importance: 0.5 });
  const finished = new Thing({
    id: "finished",
    groupId: "g1",
    name: "Finished",
    importance: 0.5,
    completionDates: [now.subtract(day)],
  });
  const notYet = new Thing({
    id: "notYet",
    groupId: "g1",
    name: "Starts tomorrow",
    importance: 1,
    startDate: now.add(day),
  });
  const low = new Thing({ id: "low", groupId: "g1", name: "Low", importance: 0.1 });
  const waitsForLow = new Thing({
    id: "waitsForLow",
    groupId: "g1",
    name: "Waits for Low",
    importance: 0.9,
    dependencies: [dependencyOn("low", "g1")],
  });
  const waitsForFinished = new Thing({
    id: "waitsForFinished",
    groupId: "g1",
    name: "Waits for Finished",
    importance: 0.4,
    dependencies: [dependencyOn("finished", "g1")],
  });
  const waitsForMissing = new Thing({
    id: "waitsForMissing",
    groupId: "g1",
    name: "Waits for a missing Thing",
    importance: 0.3,
    dependencies: [dependencyOn("missing", "g1")],
  });
  // The same id as "finished", in another group, and not finished: it blocks only the Thing of its own group.
  const sameIdOtherGroup = new Thing({ id: "finished", groupId: "g2", name: "Other Finished", importance: 0.2 });
  const waitsForOther = new Thing({
    id: "waitsForOther",
    groupId: "g2",
    name: "Waits for Other Finished",
    importance: 0.6,
    dependencies: [dependencyOn("finished", "g2")],
  });
  const things = [
    free,
    finished,
    notYet,
    low,
    waitsForLow,
    waitsForFinished,
    waitsForMissing,
    sameIdOtherGroup,
    waitsForOther,
  ];
  const library = (): ThingSet => new ThingSet(things);
  const doableNow = new Set(["Free", "Low", "Waits for Finished", "Waits for a missing Thing", "Other Finished"]);

  test("getThingsToDo returns the Things that can be done now", () => {
    expect(names(thingsToDo(library(), { onlyDoableNow: true }))).toEqual(doableNow);
  });

  test("getThingsToDo returns the same Things with a lookup that the caller passes", () => {
    const set = library();
    expect(names(thingsToDo(set, { onlyDoableNow: true, lookup: new ThingLookup(set) }))).toEqual(doableNow);
  });

  test("getThingsToDo returns every Thing that needs work when it does not check what can be done now", () => {
    expect(names(thingsToDo(library(), { onlyDoableNow: false }))).toEqual(
      names(things.filter((thing) => thing !== finished)),
    );
  });

  test("getBest picks the Thing that the most important Thing waits for", () => {
    expect(best(library())).toBe(low);
  });

  test("getBest picks the same Thing with a lookup that the caller passes", () => {
    const set = library();
    expect(best(set, { lookup: new ThingLookup(set) })).toBe(best(set));
    expect(best(set, { lookup: new ThingLookup(set) })).toBe(low);
  });

  test("getBest then picks the Thing that the next most important blocked Thing waits for", () => {
    const set = library();
    expect(best(set, { avoidSelecting: new ThingSet([low]) })).toBe(sameIdOtherGroup);
    expect(best(set, { avoidSelecting: new ThingSet([low, sameIdOtherGroup]) })).toBe(free);
  });

  test("getSorted returns the Things from best to worst", () => {
    const sorted = getSorted({
      allThings: library(),
      date: now,
      endAvailableTime: now.add(hour),
      avoidedGroups: [],
      groupAvoidanceType: "deprioritize",
      minimumImportance: 0,
      validNeedIdsByGroup: new Map(),
    });
    expect(sorted.map((thing) => thing.name)).toEqual([
      "Low",
      "Waits for Low",
      "Other Finished",
      "Waits for Other Finished",
      "Free",
      "Waits for Finished",
      "Waits for a missing Thing",
    ]);
  });
});

describe("one call builds one lookup", () => {
  const groupOfChain = new ThingGroup("g");
  const user = new ThingsUser({ id: "u1" });

  // Every Thing but the first has a dependency, so every Thing but the first asks for a lookup.
  const chain = (size: number): ThingSet =>
    new ThingSet([
      new Thing({ id: "t0", groupId: "g", name: "t0" }),
      ...Array.from(
        { length: size - 1 },
        (_, index) =>
          new Thing({
            id: `t${String(index + 1)}`,
            groupId: "g",
            name: `t${String(index + 1)}`,
            dependencies: [dependencyOn(`t${String(index)}`, "g")],
          }),
      ),
    ]);

  const heldBack = (things: ThingSet, lookup?: ThingLookup): ThingSet =>
    heldBackByUnmetNeeds({ user, allThings: things, lookup, groups: [groupOfChain], date: now, availableTime: hour });

  for (const size of [20, 200]) {
    test(`getBest builds one lookup for ${String(size)} Things`, () => {
      const things = chain(size);
      ThingLookup.buildCount = 0;

      expect(best(things)?.name).toBe("t0");
      expect(ThingLookup.buildCount).toBe(1);
    });

    test(`pickActiveThing builds one lookup for ${String(size)} Things`, () => {
      const things = chain(size);
      ThingLookup.buildCount = 0;

      const picked = pickActiveThing({
        user,
        allThings: things,
        groups: [groupOfChain],
        date: now,
        availableTime: hour,
      });
      expect(picked?.name).toBe("t0");
      expect(ThingLookup.buildCount).toBe(1);
    });

    test(`getThingsToDo builds one lookup for ${String(size)} Things`, () => {
      const things = chain(size);
      ThingLookup.buildCount = 0;

      expect(names(thingsToDo(things, { onlyDoableNow: true }))).toEqual(new Set(["t0"]));
      expect(ThingLookup.buildCount).toBe(1);
    });

    test(`getThingsToDo builds no lookup for ${String(size)} Things when the caller passes one`, () => {
      const things = chain(size);
      const lookup = new ThingLookup(things);
      ThingLookup.buildCount = 0;

      expect(names(thingsToDo(things, { onlyDoableNow: true, lookup }))).toEqual(new Set(["t0"]));
      expect(ThingLookup.buildCount).toBe(0);
    });

    test(`heldBackByUnmetNeeds builds one lookup for ${String(size)} Things`, () => {
      const things = chain(size);
      ThingLookup.buildCount = 0;

      expect(heldBack(things).size).toBe(0);
      expect(ThingLookup.buildCount).toBe(1);
    });
  }

  test("the pick and the Things that a Need holds back build no lookup when the caller passes one", () => {
    const things = chain(200);
    const lookup = new ThingLookup(things);
    ThingLookup.buildCount = 0;

    expect(best(things, { lookup })?.name).toBe("t0");
    expect(
      pickActiveThing({ user, allThings: things, lookup, groups: [groupOfChain], date: now, availableTime: hour })
        ?.name,
    ).toBe("t0");
    expect(heldBack(things, lookup).size).toBe(0);
    expect(ThingLookup.buildCount).toBe(0);
  });

  test("heldBackByUnmetNeeds returns the same Things with and without a lookup that the caller passes", () => {
    const groupWithNeed = new ThingGroup("g", [new NeedDefinition("Car", "n1")]);
    const userWithoutCar = new ThingsUser({ id: "u1", unmetNeeds: new Map([["g", ["n1"]]]) });
    const done = new Thing({ id: "done", groupId: "g", name: "Done", completionDates: [now.subtract(day)] });
    const open = new Thing({ id: "open", groupId: "g", name: "Open" });
    const needsCar = new Thing({ id: "needsCar", groupId: "g", name: "Needs the car", needs: ["n1"] });
    const needsCarAfterDone = new Thing({
      id: "needsCarAfterDone",
      groupId: "g",
      name: "Needs the car, waits for Done",
      needs: ["n1"],
      dependencies: [dependencyOn("done", "g")],
    });
    // Its open dependency blocks it with or without the car, so the Need does not hold it back.
    const needsCarAfterOpen = new Thing({
      id: "needsCarAfterOpen",
      groupId: "g",
      name: "Needs the car, waits for Open",
      needs: ["n1"],
      dependencies: [dependencyOn("open", "g")],
    });
    const things = new ThingSet([done, open, needsCar, needsCarAfterDone, needsCarAfterOpen]);
    const heldBackNeeds = (lookup?: ThingLookup): Thing[] => [
      ...heldBackByUnmetNeeds({
        user: userWithoutCar,
        allThings: things,
        lookup,
        groups: [groupWithNeed],
        date: now,
        availableTime: hour,
      }),
    ];

    ThingLookup.buildCount = 0;
    expect(heldBackNeeds()).toEqual([needsCar, needsCarAfterDone]);
    expect(ThingLookup.buildCount).toBe(1);

    const lookup = new ThingLookup(things);
    ThingLookup.buildCount = 0;
    expect(heldBackNeeds(lookup)).toEqual([needsCar, needsCarAfterDone]);
    expect(ThingLookup.buildCount).toBe(0);
  });

  test("getThingsToDo builds no lookup when it does not check what can be done now", () => {
    const things = chain(20);
    ThingLookup.buildCount = 0;

    expect([...thingsToDo(things, { onlyDoableNow: false })]).toEqual([...things]);
    expect(ThingLookup.buildCount).toBe(0);
  });

  const refused = "The lookup must be built from the set passed as allThings.";

  test("each call refuses a lookup that was built from another set of Things", () => {
    const things = chain(20);
    const stale = new ThingLookup(chain(20));

    expect(() => thingsToDo(things, { onlyDoableNow: true, lookup: stale })).toThrow(refused);
    expect(() => best(things, { lookup: stale })).toThrow(refused);
    expect(() =>
      heldBackByUnmetNeeds({
        user,
        allThings: things,
        lookup: stale,
        groups: [groupOfChain],
        date: now,
        availableTime: hour,
      }),
    ).toThrow(refused);
  });

  // No Thing reads the lookup on these paths, so only the check at the start of getThingsToDo refuses it.
  test("each call refuses a stale lookup even when no Thing reads it", () => {
    expect(() => thingsToDo(chain(20), { onlyDoableNow: false, lookup: new ThingLookup(chain(20)) })).toThrow(refused);

    const withoutDependencies = (): ThingSet =>
      new ThingSet(
        Array.from({ length: 20 }, (_, i) => new Thing({ id: `t${String(i)}`, groupId: "g", name: `t${String(i)}` })),
      );
    const freeThings = withoutDependencies();
    const stale = new ThingLookup(withoutDependencies());

    expect(() => best(freeThings, { lookup: stale })).toThrow(refused);
    expect(() =>
      heldBackByUnmetNeeds({
        user,
        allThings: freeThings,
        lookup: stale,
        groups: [groupOfChain],
        date: now,
        availableTime: hour,
      }),
    ).toThrow(refused);
  });
});
