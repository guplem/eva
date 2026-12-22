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

const call = "Life/Things/Call.thing.md";

test("a new name moves the file, and a file with no id gets one that its dependants follow", () => {
  parts.put(call, "---\nimportance: 0.5\n---\nNotes.\n");
  parts.put("Life/Things/Walk.thing.md", `---\nid: walk\ndependencies:\n  - "path:${call}"\n---\n`);
  const state = parts.reader.read();
  const written = parts.writer.writeThing(state, parts.reader.find(state, call), { name: "Call the bank" });
  expect(written).toMatchObject({ path: "Life/Things/Call the bank.thing.md", storedId: true });
  expect(parts.text(written.path)).toContain("id: id-1");
  expect(parts.text(written.path)).toContain("Notes.");
  expect(parts.text("Life/Things/Walk.thing.md")).toContain("thingId: id-1");
  expect(parts.told).toEqual(["Life/Things/Walk.thing.md", written.path]);
});

test("a new id alone tells no change", () => {
  parts.put(call, "");
  const state = parts.reader.read();
  expect(parts.writer.storeId(state, parts.reader.find(state, call))).toBe("id-1");
  expect(parts.told).toEqual([]);
});

test("refuses a text that the scan could not read back, and writes nothing", () => {
  parts.put(call, "---\nid: call\n---\n");
  const state = parts.reader.read();
  const entry = parts.reader.find(state, call);
  expect(code(() => parts.writer.writeThing(state, entry, { importance: 5 }))).toBe("thing_invalid");
  expect(parts.text(call)).toBe("---\nid: call\n---\n");
  expect(code(() => parts.writer.givenId(state, "call"))).toBe("thing_invalid");
  expect(parts.writer.givenId(state, " free ")).toBe("free");
});

test("erases a Thing 30 days after its deletion, not before", () => {
  parts.put(call, "---\nid: call\ndeletionDate: 2026-11-01T09:00:00+01:00\n---\n");
  parts.put("Life/Things/Walk.thing.md", "---\nid: walk\ndeletionDate: 2026-12-01T09:00:00+01:00\n---\n");
  expect(parts.writer.eraseOld(parts.reader.read())).toEqual([call]);
  expect(parts.writer.prepareWrite().entries.map(({ thing }) => thing.id)).toEqual(["walk"]);
});
