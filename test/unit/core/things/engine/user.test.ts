import { describe, expect, test } from "bun:test";
import { rejectionChanges } from "../../../../../src/core/things/engine/mutations.ts";
import { Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ThingsUser } from "../../../../../src/core/things/engine/user.ts";
import { duration, ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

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

describe("the time left in the session", () => {
  const start = ZonedDate.of("Europe/Madrid", 2026, 3, 29, 1, 30);
  const user = new ThingsUser({ sessionStart: start, sessionDuration: duration({ hours: 1 }) });

  test("is the whole session at its start, and zero before it and at its end", () => {
    expect(user.getRemainingSessionTime(start)).toBe(duration({ hours: 1 }));
    expect(user.getRemainingSessionTime(start.subtract(1))).toBe(0);
    expect(user.getRemainingSessionTime(start.add(duration({ hours: 1 })))).toBe(0);
    expect(user.getRemainingSessionTime(start.add(duration({ hours: 2 })))).toBe(0);
    // Elapsed time, not wall-clock time: the clocks jump from 02:00 to 03:00 in this hour.
    expect(user.getRemainingSessionTime(start.add(duration({ minutes: 59 })))).toBe(duration({ minutes: 1 }));
  });

  test("a rejection shortens the session only when it is longer than the new expected duration", () => {
    const thing = new Thing({ id: "t", groupId: "g", durationMin: 0, durationMax: duration({ minutes: 30 }) });
    // The expected duration of this edit is 0 + 3 * 0.67 = 2 minutes and 1 second.
    const edited = thing.copyWith({ durationMax: duration({ minutes: 3 }) });
    const withSession = (length: number): ThingsUser => new ThingsUser({ sessionDuration: length });
    expect(rejectionChanges(withSession(edited.expectedDuration), thing, edited, start)).toEqual({});
    expect(Object.keys(rejectionChanges(withSession(edited.expectedDuration + 1), thing, edited, start))).toEqual([
      "sessionDuration",
      "sessionStart",
    ]);
  });
});
