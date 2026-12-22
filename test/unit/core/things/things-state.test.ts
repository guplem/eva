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

test("reads the Things, the Needs and the session with one spelling of each Need", () => {
  parts.put("Life/Things/Needs.md", "# Needs\n\n- **By phone**\n");
  parts.put("Life/Things/Call.thing.md", "---\nid: call\nneeds:\n  - by PHONE\n---\n");
  parts.sessions.writeSession(parts.reader.read(), { activeThing: "call" });
  const state = parts.reader.read();
  expect(state.entries[0]?.thing.needs).toEqual(["By phone"]);
  expect(parts.reader.activeEntry(state)?.path).toBe("Life/Things/Call.thing.md");
});

test("finds a Thing by its id or its path, and says why a broken file is not one", () => {
  parts.put("Life/Things/Call.thing.md", "---\nid: call\n---\n");
  parts.put("Life/Things/Bad.thing.md", "---\nimportance: [\n---\n");
  const state = parts.reader.read();
  expect(parts.reader.find(state, "call")).toBe(parts.reader.find(state, " Life\\Things\\Call.thing.md "));
  expect(code(() => parts.reader.find(state, "nothing"))).toBe("thing_not_found");
  expect(() => parts.reader.find(state, "Life/Things/Bad.thing.md")).toThrow("is not valid");
});
