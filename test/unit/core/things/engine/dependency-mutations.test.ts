import { describe, expect, test } from "bun:test";
import {
  dependenciesChange,
  needsChange,
  withDependencyOn,
  withoutDependencyOn,
} from "../../../../../src/core/things/engine/mutations.ts";
import { Dependency, Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

const now = ZonedDate.of("UTC", 2026, 11, 29, 10);
const thing = new Thing({ id: "t1", groupId: "g1", name: "Step 2" });
const required = new Thing({ id: "t0", groupId: "g2", name: "Step 1" });

describe("ThingMutations.withDependencyOn", () => {
  test("adds a dependency like the app's editor: temporarily finished, with the dependant's id", () => {
    expect(withDependencyOn(thing, required)).toEqual([new Dependency("t0", "g2", "temporallyFinished", "t1")]);
  });

  test("keeps an existing dependency on the same Thing as it is, with its own criterion", () => {
    const existing = new Dependency("t0", "g2", "fullyFinished", "t1");
    expect(withDependencyOn(thing.copyWith({ dependencies: [existing] }), required)).toEqual([existing]);
  });
});

test("ThingMutations.withoutDependencyOn removes every dependency on that Thing, like the app's dependant editor", () => {
  const withTwo = thing.copyWith({
    dependencies: [
      Dependency.ofThing(required, "fullyFinished", "t1"),
      new Dependency("t9", "g1", "temporallyFinished", "t1"),
    ],
  });
  expect(withoutDependencyOn(withTwo, { thingId: "t0", groupId: "g2" }).map((d) => d.thingId)).toEqual(["t9"]);
});

test("ThingMutations.dependenciesChange and needsChange write the field and updateDate, like the app's repository", () => {
  const dependency = Dependency.ofThing(required, "temporallyFinished", "t1");
  expect(dependenciesChange([dependency], now)).toEqual({
    dependencies: [{ thingId: "t0", groupId: "g2", dependantThingId: "t1", completionCriteria: 1 }],
    updateDate: "2026-11-29T10:00:00.000Z",
  });
  expect(needsChange(["n1"], now)).toEqual({ needs: ["n1"], updateDate: "2026-11-29T10:00:00.000Z" });
});
