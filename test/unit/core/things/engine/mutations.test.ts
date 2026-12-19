import { describe, expect, test } from "bun:test";
import { type FinishedStatus } from "../../../../../src/core/things/engine/models.ts";
import {
  complete,
  create,
  deletionStage,
  dependantsWithoutDependencyOn,
  removeCompletion,
  reject,
  setActiveThing,
  softDeleteSwitch,
  type ThingDeletionStage,
} from "../../../../../src/core/things/engine/mutations.ts";
import { thingFromMap, thingToMap } from "../../../../../src/core/things/engine/stored.ts";
import { Dependency, Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ThingSet } from "../../../../../src/core/things/engine/thing-set.ts";
import { ThingsUser } from "../../../../../src/core/things/engine/user.ts";
import { ZonedDate, duration } from "../../../../../src/core/things/engine/zoned-date.ts";

const now = ZonedDate.of("UTC", 2000, 10, 10, 10);
const day = duration({ days: 1 });
const stored = (date: ZonedDate): string => date.toStoredText();

describe("ThingMutations.create", () => {
  test("builds a new Thing with the trimmed name and the update date", () => {
    const thing = create("g", "  Water the plants ", now);
    expect(thing.id).toBeNull();
    expect(thing.groupId).toBe("g");
    expect(thing.name).toBe("Water the plants");
    expect(thing.updateDate?.equals(now)).toBe(true);
  });

  test("stores a blank name as null", () => {
    expect(create("g", "   ", now).name).toBeNull();
  });
});

describe("ThingMutations.complete", () => {
  test("adds the completion date, keeps the dates sorted, and sets the update date", () => {
    const thing = new Thing({ id: "t", groupId: "g", completionDates: [now, now.subtract(day * 2)] });
    const fields = complete(thing, now.subtract(day), now);
    expect(fields).toEqual({
      completionDates: [stored(now.subtract(day * 2)), stored(now.subtract(day)), stored(now)],
      updateDate: stored(now),
    });
  });

  test("does not change the given Thing", () => {
    const thing = new Thing({ id: "t", groupId: "g" });
    complete(thing, now, now);
    expect(thing.completionDates).toEqual([]);
  });

  test("the written fields make the Thing finished when read back", () => {
    const thing = new Thing({ id: "t", groupId: "g" });
    const fields = complete(thing, now, now);
    const updated = thingFromMap({ ...thingToMap(thing), ...fields });
    expect(updated.fullyFinished(now.add(day))).toBe(true);
  });
});

describe("ThingMutations.removeCompletion", () => {
  test("removes the given completion date and sets the update date", () => {
    const thing = new Thing({ id: "t", groupId: "g", completionDates: [now.subtract(day), now] });
    expect(removeCompletion(thing, now.subtract(day), now)).toEqual({
      completionDates: [stored(now)],
      updateDate: stored(now),
    });
  });
});

describe("ThingMutations.reject", () => {
  test("sets the last rejection and the update date to now", () => {
    expect(reject(now)).toEqual({ lastRejection: stored(now), updateDate: stored(now) });
  });
});

describe("ThingMutations.softDeleteSwitch", () => {
  test("deletes a Thing that is not deleted", () => {
    const thing = new Thing({ id: "t", groupId: "g" });
    expect(softDeleteSwitch(thing, now)).toEqual({ deletionDate: stored(now), updateDate: stored(now) });
  });

  test("restores a deleted Thing", () => {
    const thing = new Thing({ id: "t", groupId: "g", deletionDate: now.subtract(day) });
    expect(softDeleteSwitch(thing, now)).toEqual({ deletionDate: null, updateDate: stored(now) });
  });

  test("forceDeleted deletes even a deleted Thing again", () => {
    const thing = new Thing({ id: "t", groupId: "g", deletionDate: now.subtract(day) });
    expect(softDeleteSwitch(thing, now, true)).toEqual({ deletionDate: stored(now), updateDate: stored(now) });
  });
});

describe("ThingMutations.deletionStage", () => {
  const stage = (thing: Thing): ThingDeletionStage => deletionStage(thing, 7, 30, now);

  test("soft deletes a Thing finished longer ago than the limit", () => {
    expect(stage(new Thing({ id: "t", groupId: "g", completionDates: [now.subtract(day * 8)] }))).toBe("softDelete");
  });

  test("keeps a Thing finished more recently than the limit", () => {
    expect(stage(new Thing({ id: "t", groupId: "g", completionDates: [now.subtract(day * 6)] }))).toBe("none");
  });

  test("keeps a Thing that is not finished", () => {
    expect(
      stage(new Thing({ id: "t", groupId: "g", repetitionsUnit: "day", completionDates: [now.subtract(day * 8)] })),
    ).toBe("none");
  });

  test("keeps a finished Thing that was never completed (it has no completion date to count from)", () => {
    expect(
      stage(new Thing({ id: "t", groupId: "g", repetitionsUnit: "day", finishDate: now.subtract(day * 100) })),
    ).toBe("none");
  });

  test("permanently deletes a Thing soft deleted longer ago than the limit", () => {
    expect(stage(new Thing({ id: "t", groupId: "g", deletionDate: now.subtract(day * 31) }))).toBe("hardDelete");
  });

  test("keeps a Thing soft deleted more recently than the limit", () => {
    expect(stage(new Thing({ id: "t", groupId: "g", deletionDate: now.subtract(day * 29) }))).toBe("none");
  });
});

describe("ThingMutations.dependantsWithoutDependencyOn", () => {
  const fully: FinishedStatus = "fullyFinished";
  const temporally: FinishedStatus = "temporallyFinished";

  test("removes the dependency on the deleted Thing from each dependant and keeps the other dependencies", () => {
    const onDeleted = new Dependency("deleted", "g", fully);
    const onOther = new Dependency("other", "g", temporally);
    const dependant = new Thing({ id: "a", groupId: "g", dependencies: [onDeleted, onOther] });
    const unrelated = new Thing({ id: "b", groupId: "g", dependencies: [onOther] });

    const result = [
      ...dependantsWithoutDependencyOn({ thingId: "deleted", groupId: "g" }, new ThingSet([dependant, unrelated])),
    ];

    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe("a");
    expect(result[0]?.dependencies).toEqual([onOther]);
  });

  // A Thing id is unique only inside its group (issue #93). The delete of g1/t1 must not touch a dependency on g2/t1.
  test("keeps a dependency on a Thing of another group that has the same id", () => {
    const onDeleted = new Dependency("t1", "g1", fully);
    const onSameIdOtherGroup = new Dependency("t1", "g2", fully);
    const dependsOnBoth = new Thing({ id: "a", groupId: "g1", dependencies: [onDeleted, onSameIdOtherGroup] });
    const dependsOnOtherGroupOnly = new Thing({ id: "b", groupId: "g2", dependencies: [onSameIdOtherGroup] });

    const result = [
      ...dependantsWithoutDependencyOn(
        { thingId: "t1", groupId: "g1" },
        new ThingSet([dependsOnBoth, dependsOnOtherGroupOnly]),
      ),
    ];

    expect(result.map((thing) => thing.id)).toEqual(["a"]);
    expect(result[0]?.dependencies).toEqual([onSameIdOtherGroup]);
  });
});

describe("UserMutations.setActiveThing", () => {
  const thing = new Thing({ id: "t", groupId: "g" });

  test("sets the new active Thing and the date it was set", () => {
    expect(setActiveThing(new ThingsUser(), thing, false, now)).toEqual({
      activeThing: "t",
      activeThingGroup: "g",
      activeThingSetDate: stored(now),
    });
  });

  test("clears the active Thing when there is no new Thing", () => {
    expect(setActiveThing(new ThingsUser({ activeThing: "t" }), null, true, now)).toEqual({
      activeThing: null,
      activeThingGroup: null,
      activeThingSetDate: stored(now),
    });
  });

  test("clears the active Thing when it is the given Thing and removal is asked", () => {
    const fields = setActiveThing(new ThingsUser({ activeThing: "t", activeThingGroup: "g" }), thing, true, now);
    expect(fields["activeThing"]).toBeNull();
    expect(fields["activeThingGroup"]).toBeNull();
    expect(fields["activeThingSetDate"]).toBe(stored(now));
  });
});
