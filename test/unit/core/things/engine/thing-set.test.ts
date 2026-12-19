import { describe, expect, test } from "bun:test";
import { ThingSet } from "../../../../../src/core/things/engine/thing-set.ts";
import { Thing } from "../../../../../src/core/things/engine/thing.ts";

describe("ThingSet", () => {
  test("Things with equal fields are one item, and the first one keeps its place", () => {
    const first = new Thing({ id: "t1", groupId: "g", needs: ["a", "b"] });
    const equal = new Thing({ id: "t1", groupId: "g", needs: ["b", "a"] });
    const other = new Thing({ id: "t2", groupId: "g" });
    const set = new ThingSet([first, other, equal]);
    expect([...set]).toEqual([first, other]);
    expect(set.has(equal)).toBe(true);
  });

  test("an infinite importance is not a NaN importance, and a Thing with NaN equals only itself", () => {
    const nan = new Thing({ id: "i", groupId: "g", importance: Number.NaN });
    const things = [Infinity, -Infinity].map((importance) => new Thing({ id: "i", groupId: "g", importance }));
    const set = new ThingSet([...things, nan]);
    expect(set.size).toBe(3);
    expect(set.has(nan)).toBe(true);
    expect(set.has(new Thing({ id: "i", groupId: "g", importance: Number.NaN }))).toBe(false);
  });
});
