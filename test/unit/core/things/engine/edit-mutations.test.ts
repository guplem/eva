import { describe, expect, test } from "bun:test";
import { durations, edit, importance } from "../../../../../src/core/things/engine/mutations.ts";
import { Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ZonedDate, duration } from "../../../../../src/core/things/engine/zoned-date.ts";

const now = ZonedDate.of("UTC", 2026, 1, 1, 12);
const nowStored = "2026-01-01T12:00:00.000Z";
const thing = new Thing({ id: "t1", groupId: "g1", name: "Case", description: "Step 1", importance: 2 / 3 });

describe("ThingMutations.edit", () => {
  test("returns only the stored fields that changed, plus updateDate", () => {
    const fields = edit(thing, thing.copyWith({ description: "Step 2" }), now);
    expect(fields).toEqual({ description: "Step 2", updateDate: nowStored });
  });

  test("writes null for a cleared optional field", () => {
    const dated = thing.copyWith({ startDate: ZonedDate.of("UTC", 2026, 2, 1) });
    expect(edit(dated, dated.copyWith({ startDate: null }), now)).toEqual({ startDate: null, updateDate: nowStored });
  });

  test("a new importance also clears the legacy priority, like the app's importanceChange", () => {
    expect(edit(thing, thing.copyWith({ importance: 1 }), now)).toEqual({
      importance: 1,
      priority: null,
      updateDate: nowStored,
    });
  });

  test("returns nothing when no field changed", () => {
    expect(edit(thing, thing.copyWith({ name: "Case" }), now)).toEqual({});
  });

  test("never writes the id or the group id, which live in the document path", () => {
    expect(edit(thing, thing.copyWith({ id: "x", groupId: "g2" }), now)).toEqual({});
  });
});

describe("partial updates of the app", () => {
  test("importance writes priority null, the importance and updateDate", () => {
    expect(importance(1 / 3, now)).toEqual({ priority: null, importance: 1 / 3, updateDate: nowStored });
  });

  test("durations write both durations and updateDate", () => {
    expect(durations(duration({ minutes: 5 }), duration({ minutes: 10 }), now)).toEqual({
      durationMin: 300000000,
      durationMax: 600000000,
      updateDate: nowStored,
    });
  });
});
