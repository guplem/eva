import { describe, expect, test } from "bun:test";
import { ThingsUser } from "../../../../../src/core/things/engine/user.ts";

describe("ThingsUser", () => {
  test("the active Thing reference needs both the Thing and its group", () => {
    expect(new ThingsUser({ activeThing: "t1", activeThingGroup: "g1" }).activeThingRef).toEqual({
      thingId: "t1",
      groupId: "g1",
    });
    expect(new ThingsUser({ activeThing: "t1" }).activeThingRef).toBeNull();
  });

  test("a Need is met unless the person marked it as unmet in its group", () => {
    const user = new ThingsUser({ unmetNeeds: new Map([["g1", ["n1"]]]) });
    expect(user.getUnmetNeedsForGroup("g1")).toEqual(["n1"]);
    expect(user.getUnmetNeedsForGroup("g2")).toEqual([]);
    expect(user.isNeedUnmet("g1", "n1")).toBe(true);
    expect(user.isNeedUnmet("g2", "n1")).toBe(false);
    expect(user.isNeedCovered("g1", "n1")).toBe(false);
    expect(user.isNeedCovered("g1", "n2")).toBe(true);
  });
});
