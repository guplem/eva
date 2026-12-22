import { afterEach, beforeEach, expect, test } from "bun:test";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { thingsParts, type ThingsParts } from "../../../support/things-parts.ts";

let parts: ThingsParts;

beforeEach(() => {
  parts = thingsParts();
});
afterEach(() => {
  parts.dispose();
});

function code(action: () => unknown): string {
  try {
    action();
    return "no error";
  } catch (error) {
    return isEvaError(error) ? error.code : String(error);
  }
}

test("a folder keeps the case of the disk, and must be in the area of its owner", () => {
  parts.put("Life/Things/Call.thing.md", "");
  expect(parts.paths.cleanFolder(" /life\\things/New/ ")).toBe("Life/Things/New");
  for (const folder of ["../out", ".eva/Things", "Life/a:b", "Life/con", "Life/Things/Call.thing.md"])
    expect(code(() => parts.paths.cleanFolder(folder))).toBe("thing_invalid");
});

test("a taken name gets a number, but a Thing keeps its own path", () => {
  parts.put("Life/Things/Call.thing.md", "");
  const taken = "Life/Things/Call.thing.md";
  expect(parts.paths.freePath("Life/Things", "Call", null)).toBe("Life/Things/Call (2).thing.md");
  expect(parts.paths.freePath("Life/Things", "Call", taken)).toBe(taken);
  expect(code(() => parts.paths.freePath("Life/Things", " ", null))).toBe("thing_invalid");
});

test("the header holds a name only when the file name cannot", () => {
  expect(parts.paths.headerName("Life/Things/Call.thing.md", "Call")).toBeNull();
  expect(parts.paths.headerName("Life/Things/Buy- milk.thing.md", "Buy: milk")).toBe("Buy: milk");
});
