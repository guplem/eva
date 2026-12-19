import { beforeEach, describe, expect, test } from "bun:test";
import { Dependency, Thing, ThingLookup } from "../../../../../src/core/things/engine/thing.ts";
import { duration, ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// The lookup walks the whole library, so a check of many Things must not build one per Thing (issue #40).
// The result of a check cannot show how many lookups it built, so these tests read ThingLookup.buildCount.
describe("the lookup of Things", () => {
  const now = ZonedDate.of("UTC", 2026, 5, 13, 10);
  const endAvailableTime = now.add(duration({ hours: 8 }));

  const required = new Thing({ id: "required", groupId: "g", name: "Required" });
  const free = new Thing({ id: "free", groupId: "g", name: "Free" });
  const dependant = new Thing({
    id: "dependant",
    groupId: "g",
    name: "Dependant",
    dependencies: [new Dependency("required", "g", "fullyFinished")],
  });
  const allThings = [required, free, dependant];

  beforeEach(() => {
    ThingLookup.buildCount = 0;
  });

  test("a Thing with no dependencies builds no lookup", () => {
    expect(free.blockReason(now, endAvailableTime, allThings)).toBeNull();
    expect(free.hasUnfinishedDependency(now, allThings)).toBe(false);
    expect(free.dependenciesThings(allThings)).toEqual([]);
    expect(ThingLookup.buildCount).toBe(0);
  });

  test("a Thing with a dependency builds one lookup when the caller passes none", () => {
    expect(dependant.blockReason(now, endAvailableTime, allThings)).toBe("dependency");
    expect(ThingLookup.buildCount).toBe(1);
  });

  test("a check uses the lookup that the caller passes and builds none", () => {
    const lookup = new ThingLookup(allThings);
    ThingLookup.buildCount = 0;

    expect(dependant.blockReason(now, endAvailableTime, allThings, lookup)).toBe("dependency");
    expect(dependant.blocked(now, endAvailableTime, allThings, lookup)).toBe(true);
    expect(dependant.readyToDo({ date: now, endAvailableTime, allThings, lookup })).toBe(false);
    expect(dependant.hasUnfinishedDependency(now, allThings, lookup)).toBe(true);
    expect(dependant.dependenciesThings(allThings, lookup).map(([, thing]) => thing)).toEqual([required]);
    expect(ThingLookup.buildCount).toBe(0);
  });

  test("a check refuses a lookup that was built from another set of Things", () => {
    const finished = new Thing({
      id: "required",
      groupId: "g",
      name: "Required",
      completionDates: [now.subtract(duration({ hours: 1 }))],
    });
    const stale = new ThingLookup([finished, free, dependant]);
    const refused = "The lookup must be built from the set passed as allThings.";

    expect(() => dependant.dependenciesThings(allThings, stale)).toThrow(refused);
    expect(() => dependant.blockReason(now, endAvailableTime, allThings, stale)).toThrow(refused);
  });
});
