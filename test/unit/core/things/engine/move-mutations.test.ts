import { describe, expect, test } from "bun:test";
import { NeedDefinition, ThingGroup } from "../../../../../src/core/things/engine/models.ts";
import { dependantsPointedTo, reconcileNeeds } from "../../../../../src/core/things/engine/mutations.ts";
import { Dependency, Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ThingSet } from "../../../../../src/core/things/engine/thing-set.ts";
import { ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

const now = ZonedDate.of("UTC", 2026, 1, 1, 12);

describe("ThingMutations.reconcileNeeds", () => {
  const source = new ThingGroup("g1", [new NeedDefinition("Car", "n1"), new NeedDefinition("Laptop", "n2")]);
  const target = new ThingGroup("g2", [new NeedDefinition("  car ", "m1")]);

  test("maps each Need by its normalized name and creates the missing ones for the target group", () => {
    const result = reconcileNeeds(["n1", "n2"], source, target);

    expect(result.needsToAdd.map((need) => need.name)).toEqual(["Laptop"]);
    expect(result.needIds).toEqual(["m1", result.needsToAdd[0]?.id ?? ""]);
  });

  test("drops a Need that the source group does not define", () => {
    const result = reconcileNeeds(["ghost"], source, target);
    expect(result.needIds).toEqual([]);
    expect(result.needsToAdd).toEqual([]);
  });
});

describe("ThingMutations.dependantsPointedTo", () => {
  test("points the dependencies on the old Thing to its new place, with a new updateDate, and keeps the others", () => {
    const onOld = new Dependency("t1", "g1", "fullyFinished", "d1");
    const onOther = new Dependency("t9", "g1", "fullyFinished", "d1");
    const dependant = new Thing({ id: "d1", groupId: "g1", dependencies: [onOld, onOther] });
    const unrelated = new Thing({ id: "u1", groupId: "g1", dependencies: [onOther] });
    const moved = new Thing({ id: "t1", groupId: "g1" });

    const result = [
      ...dependantsPointedTo(
        { thingId: "t1", groupId: "g1" },
        { thingId: "t2", groupId: "g2" },
        new ThingSet([dependant, unrelated, moved]),
        now,
      ),
    ];

    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe("d1");
    expect(result[0]?.updateDate?.equals(now)).toBe(true);
    expect(result[0]?.dependencies).toEqual([new Dependency("t2", "g2", "fullyFinished", "d1"), onOther]);
  });
});
