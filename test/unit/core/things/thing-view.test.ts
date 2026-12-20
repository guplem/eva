import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { Dependency } from "../../../../src/core/things/engine/thing.ts";
import { duration, ZonedDate } from "../../../../src/core/things/engine/zoned-date.ts";
import { parseScheduleWindows, scheduleWindowText } from "../../../../src/core/things/schedule-text.ts";
import { dueSoon, matchesState, viewThing } from "../../../../src/core/things/thing-view.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";

const zone = "Europe/Madrid";
let vault: string;
let now: Date;
let ids: number;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-thing-view-"));
  // 10:00 in Madrid.
  now = new Date("2026-12-20T09:00:00Z");
  ids = 0;
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function service(): ThingsService {
  return new ThingsService({
    vaultPath: vault,
    owner: "person",
    clock: { now: () => now },
    timeZone: () => zone,
    newId: () => `id-${String(++ids)}`,
  });
}

const day = (text: string): ZonedDate =>
  ZonedDate.of(zone, ...(text.split("-").map(Number) as [number, number, number]));

function dueNames(things: ThingsService): string[] {
  const overview = things.overview();
  return dueSoon(overview.entries, overview.now).map(
    ({ entry, daysLeft }) => `${entry.thing.name ?? ""} ${String(daysLeft)}`,
  );
}

describe("due soon (D15)", () => {
  test("shows a Thing with 8 days left and hides one with 7", () => {
    const things = service();
    things.create({ name: "Eight", fields: { finishDate: day("2026-12-28") } });
    things.create({ name: "Seven", fields: { finishDate: day("2026-12-27") } });
    expect(dueNames(things)).toEqual(["Eight 8"]);
  });

  test("counts calendar days: a finish late today is 0 days left", () => {
    const things = service();
    things.create({ name: "Today", fields: { finishDate: ZonedDate.of(zone, 2026, 12, 20, 23, 30) } });
    things.create({ name: "Tomorrow", fields: { finishDate: ZonedDate.of(zone, 2026, 12, 21, 0, 30) } });
    expect(dueNames(things)).toEqual(["Today 0", "Tomorrow 1"]);
  });

  test("hides a Thing whose start is tomorrow, and shows it on its start day", () => {
    const things = service();
    // 9 days left is no Fibonacci number: only the start day shows it.
    things.create({ name: "Later", fields: { startDate: day("2026-12-21"), finishDate: day("2026-12-30") } });
    expect(dueNames(things)).toEqual([]);
    now = new Date("2026-12-21T07:00:00Z");
    expect(dueNames(things)).toEqual(["Later 9"]);
    now = new Date("2026-12-22T07:00:00Z");
    expect(dueNames(things)).toEqual(["Later 8"]);
  });

  test("shows a passed finish every day until the Thing is done", () => {
    const things = service();
    const late = things.create({ name: "Late", fields: { finishDate: day("2026-12-10") } });
    expect(dueNames(things)).toEqual(["Late -10"]);
    things.complete(late.thing.id ?? "");
    expect(dueNames(things)).toEqual([]);
  });

  test("never shows a deleted Thing or one with no finish", () => {
    const things = service();
    const gone = things.create({ name: "Gone", fields: { finishDate: day("2026-12-21") } });
    things.create({ name: "Open" });
    things.delete(gone.thing.id ?? "");
    expect(dueNames(things)).toEqual([]);
  });

  test("has no upper limit", () => {
    const things = service();
    things.create({ name: "Far", fields: { finishDate: day("2026-12-20").add(duration({ days: 89 })) } });
    expect(dueNames(things)).toEqual(["Far 89"]);
  });
});

describe("the view of a Thing", () => {
  test("names its state, Needs, dependencies and dates in the person's zone", () => {
    const things = service();
    const first = things.create({ name: "First" });
    const second = things.create({
      name: "Second",
      folder: "Projects/2026-01-01-0000-example-app",
      fields: { needs: ["At home"], finishDate: day("2026-12-31") },
    });
    things.edit(second.thing.id ?? "", { dependencies: [Dependency.ofThing(first.thing, "temporallyFinished")] });
    const overview = things.overview();
    const entry = overview.entries.find(({ thing }) => thing.id === "id-2");
    if (entry === undefined) throw new Error("missing");
    const view = viewThing(overview, entry);
    expect(view.path).toBe("Projects/2026-01-01-0000-example-app/Second.thing.md");
    expect(view.folder).toBe("Projects/2026-01-01-0000-example-app");
    expect(view.needs).toEqual(["At home"]);
    expect(view.dependencies).toEqual([
      {
        thingId: "id-1",
        name: "First",
        path: "Life/Things/First.thing.md",
        completionCriteria: "temporallyFinished",
        completed: false,
      },
    ]);
    expect(view.finishDate).toBe("2026-12-31T00:00:00+01:00");
    expect(view.importance).toBe("mandatory");
    expect(view.durationMax).toBe("5m");
    expect(view.state).toBe("blocked");
    expect(view.blockReason).toBe("dependency");
    expect(view.completion).toBe("notStarted");
    expect(view.active).toBe(false);
  });

  test("a state filter hides deleted Things unless it asks for them", () => {
    const things = service();
    const gone = things.create({ name: "Gone" });
    things.delete(gone.thing.id ?? "");
    const overview = things.overview();
    const view = viewThing(overview, overview.entries[0] ?? (undefined as never));
    expect(matchesState(view, null)).toBe(false);
    expect(matchesState(view, "deleted")).toBe(true);
    expect(matchesState(view, "all")).toBe(true);
    expect(matchesState(view, "blocked")).toBe(false);
  });

  test("`eva things` sees the time of the session, and no limit with no session, as the web app (#1452)", () => {
    const things = service();
    things.create({ name: "Long", fields: { durationMin: duration({ hours: 2 }) } });
    const state = (): string => {
      const overview = things.overview();
      const view = viewThing(overview, overview.entries[0] ?? (undefined as never));
      return `${view.state} ${String(view.blockReason)}`;
    };
    expect(state()).toBe("ready null");
    things.startSession(duration({ minutes: 20 }));
    expect(state()).toBe("blocked time");
  });

  test("an unmet Need of the session blocks a Thing in `eva things` too, as on the Things page (#1452)", () => {
    const things = service();
    things.create({ name: "Walk", fields: { needs: ["No rain"] } });
    things.setUnmetNeeds(["no rain"]);
    const overview = things.overview();
    const view = viewThing(overview, overview.entries[0] ?? (undefined as never));
    expect(view.unmetNeeds).toEqual(["No rain"]);
    expect(matchesState(view, "ready")).toBe(false);
    expect(matchesState(view, "blocked")).toBe(true);
  });
});

describe("schedule text", () => {
  test("reads days, ranges and words, and writes them back", () => {
    const schedule = parseScheduleWindows(["mon-fri 09:00-17:00", "weekends 10:00-12:30"], null);
    expect(schedule?.list?.map(scheduleWindowText)).toEqual(["mon,tue,wed,thu,fri 09:00-17:00", "sat,sun 10:00-12:30"]);
  });

  test("keeps the id of a window that stays the same", () => {
    const before = parseScheduleWindows(["daily 08:00-09:00"], null);
    const after = parseScheduleWindows(["daily 08:00-09:00"], before);
    expect(after?.list?.[0]?.id).toBe(before?.list?.[0]?.id ?? "none");
  });

  test("refuses an end before the start, and a bad day", () => {
    for (const spec of ["mon 10:00-09:00", "funday 09:00-10:00", "mon 9-10"]) {
      try {
        parseScheduleWindows([spec], null);
        throw new Error("no error");
      } catch (error) {
        expect(isEvaError(error, "thing_invalid")).toBe(true);
      }
    }
  });
});
