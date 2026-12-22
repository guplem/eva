import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AlertCenter, type Alert } from "../../../../src/core/alerts/alert-center.ts";
import type {
  CalendarAccess,
  CalendarEventCopy,
  CalendarEventData,
  ThingCalendarPort,
} from "../../../../src/core/things/thing-calendar.ts";
import { ThingCalendarKeeper } from "../../../../src/core/things/thing-calendar-keeper.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";

const dentistPath = "Life/Things/Dentist.thing.md";
const dentist = "---\nid: dentist\nstartDate: 2026-10-17T12:00:00+00:00\nfinishDate: 2026-10-17T13:00:00+00:00\n---\n";

let vault: string;
let clock: Date;
let hub: boolean;
let turnRuns: boolean;
let access: CalendarAccess;
let events: Map<string, CalendarEventCopy>;
let heard: Alert[];
let logs: string[];
let background: Promise<unknown>[];
let failing: boolean;
/** Runs while a write waits for the vault lock. */
let whileWaiting: () => void;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-thing-calendar-"));
  put(dentistPath, dentist);
  clock = new Date("2026-10-17T10:00:00Z");
  hub = true;
  turnRuns = false;
  access = "ready";
  events = new Map();
  heard = [];
  logs = [];
  background = [];
  failing = false;
  whileWaiting = () => undefined;
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function put(path: string, text: string): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
}

function keep(id: string, data: CalendarEventData): Promise<CalendarEventCopy> {
  if (failing) return Promise.reject(new Error("Google is down."));
  const start = { at: data.startAt };
  const event = { id, etag: `"${id}"`, title: data.title, start, end: { at: data.endAt }, thingId: data.thingId };
  events.set(id, event);
  return Promise.resolve(event);
}

/** One calendar in memory. */
const port: ThingCalendarPort = {
  access: () => Promise.resolve(access),
  account: () => "person@example.com",
  calendarExists: () => Promise.resolve(true),
  createCalendar: () => Promise.resolve("cal"),
  events: () => Promise.resolve([...events.values()]),
  event: (_calendar, id) => Promise.resolve(events.get(id) ?? null),
  createEvent: (_calendar, data) => keep(`event-${data.thingId}`, data),
  changeEvent: (_calendar, id, data) => keep(id, data),
  deleteEvent: (_calendar, id) => {
    events.delete(id);
    return Promise.resolve();
  },
};

function make(vaultPath: string | null = vault): { keeper: ThingCalendarKeeper; things: ThingsService } {
  const alerts = new AlertCenter({ now: () => clock });
  alerts.onAlert((alert) => {
    heard.push(alert);
  });
  const things = new ThingsService({
    vaultPath: vault,
    owner: "person",
    clock: { now: () => clock },
    timeZone: () => "UTC",
  });
  const keeper = new ThingCalendarKeeper({
    vaultPath,
    things: vaultPath === null ? null : things,
    port,
    timeZone: () => "UTC",
    now: () => clock,
    isHub: () => hub,
    exclusive: async (work) => {
      await Promise.resolve();
      whileWaiting();
      return work();
    },
    vaultTurnRunning: () => turnRuns,
    alerts,
    logger: { log: (level, message) => logs.push(`${level} ${message}`) },
    inBackground: (_what, task) => background.push(task()),
  });
  return { keeper, things };
}

const fileOf = (path: string): string => readFileSync(join(vault, path), "utf8");

describe("ThingCalendarKeeper", () => {
  test("only the hub syncs, answers and alerts", async () => {
    hub = false;
    const { keeper, things } = make();
    await keeper.pass();
    await keeper.answer("dentist", "restore");
    keeper.changed(things.get(dentistPath));
    keeper.reported({ paths: [dentistPath] });
    expect(background).toEqual([]);
    expect(events.size).toBe(0);
    hub = true;
    await keeper.pass();
    expect([...events.keys()]).toEqual(["event-dentist"]);
    expect(fileOf(dentistPath)).toContain("event-dentist");
  });

  test("a write waits for the end of a turn, and for the end of a vault upgrade", async () => {
    turnRuns = true;
    const { keeper } = make();
    await keeper.pass();
    expect(fileOf(dentistPath)).toBe(dentist);
    turnRuns = false;
    put(".git/HEAD", "ref: refs/heads/upgrade-v3\n");
    await keeper.pass();
    expect(fileOf(dentistPath)).toBe(dentist);
    put(".git/HEAD", "ref: refs/heads/main\n");
    await keeper.pass();
    expect(fileOf(dentistPath)).toContain("event-dentist");
  });

  test("a write does not run when a vault upgrade opens while it waits for the lock", async () => {
    const { keeper } = make();
    whileWaiting = () => {
      // The event exists, so this is the write of its link: an earlier write must not stop at the first check.
      if (events.size > 0) put(".git/HEAD", "ref: refs/heads/upgrade-v3\n");
    };
    await keeper.pass();
    expect(events.size).toBe(1);
    expect(fileOf(dentistPath)).toBe(dentist);
  });

  test("a changed Thing syncs apart from its write", async () => {
    const { keeper, things } = make();
    keeper.changed(things.get(dentistPath));
    expect(events.size).toBe(0);
    await Promise.all(background);
    expect([...events.keys()]).toEqual(["event-dentist"]);
  });

  test("a report skips Eva's own work and a gone file, and one failure stops no other", async () => {
    put(".eva/Things/Mail.thing.md", dentist.replace("dentist", "mail"));
    const { keeper, things } = make();
    const get = things.get.bind(things);
    things.get = (path) => {
      if (path === "locked") throw new Error("The file is locked.");
      return get(path);
    };
    keeper.reported({ paths: [".eva\\Things\\Mail.thing.md", "Life/Things/Gone.thing.md", "locked", dentistPath] });
    await Promise.all(background);
    expect([...events.keys()]).toEqual(["event-dentist"]);
    expect(logs).toEqual(["error The calendar event of a Thing failed."]);
  });

  test("Eva alerts at a start herself only when she cannot write the calendar", async () => {
    access = "calendarOff";
    const { keeper } = make();
    keeper.alertStarts();
    await keeper.pass();
    await keeper.pass();
    expect(heard.map((alert) => alert.key)).toEqual(["things_calendar_off"]);
    heard = [];
    keeper.alertStarts();
    expect(heard).toEqual([]);
    clock = new Date("2026-10-17T12:00:30Z");
    keeper.alertStarts();
    keeper.alertStarts();
    expect(heard.map((alert) => alert.message)).toEqual(['"Dentist" starts now.']);
  });

  test("a start before the first pass waits for it", async () => {
    access = "calendarOff";
    const { keeper } = make();
    clock = new Date("2026-10-17T12:00:30Z");
    keeper.alertStarts();
    await keeper.pass();
    keeper.alertStarts();
    expect(heard.map((alert) => alert.key)).toContain("thing_start:dentist");
  });

  test("a failed pass is a problem that ends with the next pass that works", async () => {
    failing = true;
    const { keeper } = make();
    await keeper.pass();
    expect(heard.at(-1)).toMatchObject({ level: "warn" });
    failing = false;
    await keeper.pass();
    expect(heard.at(-1)?.message).toContain("Eva updates the calendar events of the Things again.");
  });

  test("a deleted event asks the person, and the answer closes the question", async () => {
    const { keeper } = make();
    await keeper.pass();
    events.clear();
    await keeper.pass();
    expect(heard.at(-1)?.key).toBe("thing_calendar:dentist");
    await keeper.answer("dentist", "restore");
    expect(events.size).toBe(1);
  });

  test("an edited event changes the Thing, and Eva tells it as news", async () => {
    const { keeper } = make();
    await keeper.pass();
    const event = events.get("event-dentist")!;
    events.set(event.id, { ...event, etag: '"edited"', end: { at: "2026-10-17T14:00:00Z" } });
    await keeper.pass();
    expect(heard.at(-1)).toMatchObject({ key: "thing_calendar_change:dentist", level: "news" });
    expect(fileOf(dentistPath)).toContain("14:00");
  });

  test("with no vault, nothing runs", async () => {
    const { keeper, things } = make(null);
    await keeper.pass();
    keeper.changed(things.get(dentistPath));
    keeper.reported({ paths: [dentistPath] });
    keeper.alertStarts();
    expect(background).toEqual([]);
    expect(heard).toEqual([]);
  });
});
