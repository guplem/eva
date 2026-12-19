import { expect, test } from "bun:test";
import { importanceLevelOf, importanceLevels } from "../../../../../src/core/things/engine/models.ts";
import { Thing } from "../../../../../src/core/things/engine/thing.ts";

test("the four levels have the exact values of the app's slider (0 to 1 in 3 divisions)", () => {
  expect(Object.values(importanceLevels)).toEqual([0, 1 / 3, 2 / 3, 1]);
});

test("the default importance of a new Thing is the mandatory level", () => {
  expect(new Thing({ groupId: "g" }).importance).toBe(importanceLevels.mandatory);
});

test("of() groups any value like the app's labels", () => {
  expect(importanceLevelOf(0.0)).toBe("negligible");
  expect(importanceLevelOf(0.24)).toBe("negligible");
  expect(importanceLevelOf(0.25)).toBe("desirable");
  expect(importanceLevelOf(1 / 3)).toBe("desirable");
  expect(importanceLevelOf(0.5)).toBe("mandatory");
  expect(importanceLevelOf(2 / 3)).toBe("mandatory");
  expect(importanceLevelOf(0.75)).toBe("critical");
  expect(importanceLevelOf(1.0)).toBe("critical");
});
