import { describe, expect, test } from "bun:test";
import { Dependency, Thing } from "../../../../../src/core/things/engine/thing.ts";

describe("invalidReason", () => {
  test("a Thing with a name or a description is valid", () => {
    expect(new Thing({ id: "a", groupId: "g", name: "Read" }).invalidReason([])).toBeNull();
    expect(new Thing({ id: "a", groupId: "g", description: "Only a description" }).invalidReason([])).toBeNull();
  });

  test("a Thing needs a name or a description that is not only spaces", () => {
    expect(new Thing({ id: "a", groupId: "g", name: "  ", description: "" }).invalidReason([])).toBe(
      "nameOrDescriptionRequired",
    );
  });

  test("a Thing cannot depend on itself through other Things", () => {
    const a = new Thing({
      id: "a",
      groupId: "g",
      name: "A",
      dependencies: [new Dependency("b", "g", "fullyFinished", "a")],
    });
    const b = new Thing({
      id: "b",
      groupId: "g",
      name: "B",
      dependencies: [new Dependency("a", "g", "fullyFinished", "b")],
    });
    expect(a.invalidReason([a, b])).toBe("circularDependencies");
  });
});
