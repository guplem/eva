import { afterEach, beforeEach, expect, test } from "bun:test";
import { ThingsSession } from "../../../../src/core/things/things-session.ts";
import { duration } from "../../../../src/core/things/engine/zoned-date.ts";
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

const hour = duration({ hours: 1 });

test("a session picks a Thing at its start, and its end can clear it", () => {
  parts.put("Life/Things/Call.thing.md", "---\nid: call\n---\n");
  const session = new ThingsSession(parts);
  expect(session.pickActive()).toMatchObject({ active: null, reason: "noSessionTime" });
  expect(session.startSession(hour)).toMatchObject({ active: { path: "Life/Things/Call.thing.md" }, reason: "picked" });
  expect(session.view()).toMatchObject({ remaining: hour, active: { path: "Life/Things/Call.thing.md" } });
  expect(session.endSession().active).not.toBeNull();
  expect(session.endSession({ clearActive: true }).active).toBeNull();
});

test("says how many Things only an unmet Need holds back, and a preview writes nothing", () => {
  parts.put("Life/Things/Call.thing.md", "---\nid: call\nneeds:\n  - By phone\n---\n");
  const session = new ThingsSession(parts);
  session.setUnmetNeeds(["By phone"]);
  const told = parts.told.length;
  expect(session.previewPick({ availableTime: hour })).toMatchObject({ thing: null, reason: "nothingToDo" });
  expect(session.previewPick({ availableTime: hour }).heldBack).toHaveLength(1);
  expect(parts.told).toHaveLength(told);
});

test("refuses a deleted active Thing and a minimum importance over 1", () => {
  parts.put("Life/Things/Call.thing.md", "---\nid: call\ndeletionDate: 2026-12-19T09:00:00+01:00\n---\n");
  const session = new ThingsSession(parts);
  expect(code(() => session.setActive("call"))).toBe("thing_invalid");
  expect(code(() => session.setSessionSettings({ minimumImportanceRequired: 2 }))).toBe("thing_invalid");
});
