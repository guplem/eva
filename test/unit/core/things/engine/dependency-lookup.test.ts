import { describe, expect, test } from "bun:test";
import { Dependency, Thing } from "../../../../../src/core/things/engine/thing.ts";
import type { FinishedStatus } from "../../../../../src/core/things/engine/models.ts";
import { duration, ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// A Thing id is unique only inside its group. These tests pin that a dependency is found by group and id (issue #93).
const dependencyOn = (groupId: string, thingId: string, criteria: FinishedStatus = "fullyFinished"): Dependency =>
  new Dependency(thingId, groupId, criteria);

const thing = (
  groupId: string,
  id: string,
  options: { dependencies?: Dependency[]; completionDates?: ZonedDate[] } = {},
): Thing =>
  new Thing({
    id,
    groupId,
    name: `${groupId}/${id}`,
    dependencies: options.dependencies ?? [],
    completionDates: options.completionDates ?? [],
  });

const now = ZonedDate.of("UTC", 2026, 5, 13, 10);

// A Thing has no value equality for the tests here, so each case compares the Things by identity.
const things = (pairs: readonly (readonly [Dependency, Thing])[] | null): Thing[] =>
  (pairs ?? []).map(([, found]) => found);

describe("dependenciesThings", () => {
  const inGroup1 = thing("g1", "t1", { dependencies: [dependencyOn("g2", "x")] });
  const inGroup2 = thing("g2", "t1");
  const dependency = dependencyOn("g1", "t1");
  const dependant = thing("g1", "dependant", { dependencies: [dependency] });

  // Both orders: a lookup by id only keeps the last Thing with that id, so one order alone could pass by luck.
  test("finds the Thing of the same group when a Thing of another group has the same id", () => {
    for (const all of [
      [dependant, inGroup1, inGroup2],
      [dependant, inGroup2, inGroup1],
    ]) {
      const found = dependant.dependenciesThings(all);
      expect(found).toHaveLength(1);
      expect(found[0]?.[0].key).toBe(dependency.key);
      expect(found[0]?.[1]).toBe(inGroup1);
    }
  });

  test("never uses a Thing of another group when the Thing of the dependency is missing", () => {
    expect(dependant.dependenciesThings([dependant, inGroup2])).toEqual([]);
  });

  test("the dependant is blocked by its own dependency, not by the finished Thing that shares the id", () => {
    const unfinished = thing("g1", "t1");
    const finished = thing("g2", "t1", { completionDates: [now.subtract(duration({ hours: 1 }))] });
    for (const all of [
      [dependant, unfinished, finished],
      [dependant, finished, unfinished],
    ]) {
      expect(dependant.hasUnfinishedDependency(now, all)).toBe(true);
      expect(dependant.blockReason(now, now.add(duration({ hours: 8 })), all)).toBe("dependency");
    }
  });
});

describe("dependantsOfThing", () => {
  test("returns only the Things that depend on this Thing, not on a Thing of another group with the same id", () => {
    const inGroup1 = thing("g1", "t1");
    const inGroup2 = thing("g2", "t1");
    const dependsOnGroup1 = thing("g1", "a", { dependencies: [dependencyOn("g1", "t1")] });
    const dependsOnGroup2 = thing("g1", "b", { dependencies: [dependencyOn("g2", "t1")] });
    const all = [inGroup1, inGroup2, dependsOnGroup1, dependsOnGroup2];

    expect(things(inGroup1.dependantsOfThing(all))).toEqual([dependsOnGroup1]);
    expect(things(inGroup2.dependantsOfThing(all))).toEqual([dependsOnGroup2]);
  });

  test("a Thing that repeats does not report the dependants of a Thing of another group as blocked", () => {
    const repeats = new Thing({ id: "t1", groupId: "g1", name: "Repeats", repetitionsUnit: "day" });
    const dependsOnOtherGroup = thing("g1", "b", { dependencies: [dependencyOn("g2", "t1")] });

    expect(
      repeats.getDependantsBlockedBecauseRequireThisThingToBeFullyFinished([repeats, dependsOnOtherGroup]),
    ).toEqual([]);
  });
});

describe("hasCircularDependencies", () => {
  test("reports no cycle when only a Thing of another group with the same id depends back", () => {
    const start = thing("g1", "a", { dependencies: [dependencyOn("g1", "t1")] });
    const required = thing("g1", "t1");
    const sameIdOtherGroup = thing("g2", "t1", { dependencies: [dependencyOn("g1", "a")] });
    expect(start.hasCircularDependencies([start, required, sameIdOtherGroup])).toBe(false);
    expect(start.hasCircularDependencies([start, sameIdOtherGroup, required])).toBe(false);
  });

  test("reports a real cycle when a Thing of another group shares the id of a Thing in the chain", () => {
    const start = thing("g1", "a", { dependencies: [dependencyOn("g1", "t1")] });
    const required = thing("g1", "t1", { dependencies: [dependencyOn("g1", "a")] });
    const sameIdOtherGroup = thing("g2", "t1");
    expect(start.hasCircularDependencies([start, required, sameIdOtherGroup])).toBe(true);
    expect(start.hasCircularDependencies([start, sameIdOtherGroup, required])).toBe(true);
  });

  test("reports no cycle when the chain reaches a Thing of another group that shares the id of the start", () => {
    const start = thing("g1", "a", { dependencies: [dependencyOn("g1", "b")] });
    const middle = thing("g1", "b", { dependencies: [dependencyOn("g2", "a")] });
    const sameIdAsStart = thing("g2", "a");
    expect(start.hasCircularDependencies([start, middle, sameIdAsStart])).toBe(false);
    expect(start.hasCircularDependencies([sameIdAsStart, middle, start])).toBe(false);
  });

  test("a visited Thing does not hide a Thing of another group with the same id", () => {
    // The search visits g1/x first. It must still visit g2/x, which closes the cycle.
    const start = thing("g1", "a", { dependencies: [dependencyOn("g1", "m")] });
    const middle = thing("g1", "m", { dependencies: [dependencyOn("g1", "x"), dependencyOn("g2", "x")] });
    const deadEnd = thing("g1", "x");
    const closesTheCycle = thing("g2", "x", { dependencies: [dependencyOn("g1", "a")] });
    expect(start.hasCircularDependencies([start, middle, closesTheCycle, deadEnd])).toBe(true);
    expect(start.hasCircularDependencies([start, middle, deadEnd, closesTheCycle])).toBe(true);
  });
});
