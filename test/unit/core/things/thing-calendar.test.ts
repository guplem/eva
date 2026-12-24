import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ZonedDate } from "../../../../src/core/things/engine/zoned-date.ts";
import {
  calendarStateFile,
  ThingCalendar,
  type CalendarAccess,
  type CalendarEventCopy,
  type CalendarEventData,
  type ThingCalendarPort,
} from "../../../../src/core/things/thing-calendar.ts";
import type { ThingEntry } from "../../../../src/core/things/thing-scan.ts";
import { ThingsService } from "../../../../src/core/things/things-service.ts";

const zone = "Europe/Madrid";
let vault: string;
let now: Date;
let ids: number;

/** Google Calendar in memory: calendars by id, each with its events. */
class FakeCalendar implements ThingCalendarPort {
  accessState: CalendarAccess = "ready";
  email: string | null = "person@example.com";
  readonly calendars = new Map<string, Map<string, CalendarEventCopy>>();
  readonly calls: string[] = [];
  private count = 0;

  access(): Promise<CalendarAccess> {
    return Promise.resolve(this.accessState);
  }
  account(): string | null {
    return this.email;
  }
  calendarExists(calendarId: string): Promise<boolean> {
    return Promise.resolve(this.calendars.has(calendarId));
  }
  createCalendar(name: string): Promise<string> {
    const id = `cal-${String(++this.count)}`;
    this.calls.push(`calendar ${name}`);
    this.calendars.set(id, new Map());
    return Promise.resolve(id);
  }
  /** Runs when Eva creates an event, as a change that lands during a pass. */
  onCreate: (() => void) | null = null;
  events(calendarId: string): Promise<readonly CalendarEventCopy[]> {
    return Promise.resolve([...(this.calendars.get(calendarId)?.values() ?? [])]);
  }
  event(calendarId: string, eventId: string): Promise<CalendarEventCopy | null> {
    return Promise.resolve(this.calendars.get(calendarId)?.get(eventId) ?? null);
  }
  createEvent(calendarId: string, data: CalendarEventData): Promise<CalendarEventCopy> {
    const id = `ev-${String(++this.count)}`;
    this.calls.push(`create ${data.title}`);
    this.onCreate?.();
    return Promise.resolve(this.put(calendarId, id, data));
  }
  changeEvent(calendarId: string, eventId: string, data: CalendarEventData): Promise<CalendarEventCopy | null> {
    this.calls.push(`change ${data.title}`);
    if (this.calendars.get(calendarId)?.has(eventId) !== true) return Promise.resolve(null);
    return Promise.resolve(this.put(calendarId, eventId, data));
  }
  deleteEvent(calendarId: string, eventId: string): Promise<void> {
    this.calls.push(`delete ${eventId}`);
    this.calendars.get(calendarId)?.delete(eventId);
    return Promise.resolve();
  }
  /** A person's edit in Google Calendar: a new etag. */
  edit(eventId: string, change: Partial<CalendarEventCopy>): void {
    for (const events of this.calendars.values()) {
      const event = events.get(eventId);
      if (event !== undefined) events.set(eventId, { ...event, ...change, etag: `"${String(++this.count)}"` });
    }
  }
  allEvents(): CalendarEventCopy[] {
    return [...this.calendars.values()].flatMap((events) => [...events.values()]);
  }
  private put(calendarId: string, id: string, data: CalendarEventData): CalendarEventCopy {
    const event = {
      id,
      etag: `"${String(++this.count)}"`,
      title: data.title,
      start: { at: data.startAt },
      end: { at: data.endAt },
      thingId: data.thingId,
    };
    this.calendars.get(calendarId)?.set(id, event);
    return event;
  }
}

interface Setup {
  readonly things: ThingsService;
  readonly calendar: ThingCalendar;
  readonly google: FakeCalendar;
  readonly asked: Map<string, string>;
  readonly failures: (string | null)[];
  readonly offs: number[];
  readonly notices: string[];
  blockWrites: boolean;
}

function setup(): Setup {
  const google = new FakeCalendar();
  const asked = new Map<string, string>();
  const failures: (string | null)[] = [];
  const offs: number[] = [];
  const notices: string[] = [];
  const things = new ThingsService({
    vaultPath: vault,
    owner: "person",
    clock: { now: () => now },
    timeZone: () => zone,
    newId: () => `id-${String(++ids)}`,
  });
  const result: Setup = { things, google, asked, failures, offs, notices, blockWrites: false, calendar: null as never };
  const calendar = new ThingCalendar({
    vaultPath: vault,
    things,
    port: google,
    timeZone: () => zone,
    now: () => now,
    write: <T>(work: () => T) => Promise.resolve(result.blockWrites ? null : { done: work() }),
    alerts: {
      ask: (key, message) => asked.set(key, message),
      close: (key) => asked.delete(key),
      failure: (message) => failures.push(message),
      calendarOff: () => offs.push(1),
      notice: (_thingId, message) => notices.push(message),
    },
  });
  return Object.assign(result, { calendar });
}

const at = (hour: number, day = 21): ZonedDate => ZonedDate.of(zone, 2026, 12, day, hour);

function narrow(things: ThingsService, name = "Dentist", from = 10, to = 14): ThingEntry {
  return things.create({ name, fields: { startDate: at(from), finishDate: at(to) } });
}

const read = (path: string): string => readFileSync(join(vault, path), "utf-8");

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-thing-calendar-"));
  now = new Date("2026-12-20T09:00:00Z");
  ids = 0;
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("the pass", () => {
  test("a Thing with a window of 4 hours gets an event in Eva's calendar", async () => {
    const { things, calendar, google } = setup();
    const entry = narrow(things);
    await calendar.pass();
    expect(google.calls).toEqual(["calendar Eva", "create Dentist"]);
    const [event] = google.allEvents();
    expect(event?.start).toEqual({ at: "2026-12-21T10:00:00+01:00" });
    expect(event?.end).toEqual({ at: "2026-12-21T14:00:00+01:00" });
    expect(event?.thingId).toBe("id-1");
    expect(read(entry.path)).toContain(`calendar:\n  eventId: ${event?.id ?? ""}\n  etag: '${event?.etag ?? ""}'\n`);
    expect(JSON.parse(read(calendarStateFile))).toEqual({ calendarId: "cal-1", account: "person@example.com" });
    expect(calendar.canWrite).toBe(true);
    // A second pass changes nothing.
    await calendar.pass();
    expect(google.calls).toHaveLength(2);
  });

  test("a Thing with a wide window, or with no finish, gets no event", async () => {
    const { things, calendar, google } = setup();
    narrow(things, "Wide", 10, 34);
    things.create({ name: "Open", fields: { startDate: at(10) } });
    await calendar.pass();
    expect(google.allEvents()).toEqual([]);
  });

  test("a completed Thing loses its event and its key", async () => {
    const { things, calendar, google } = setup();
    const entry = narrow(things);
    await calendar.pass();
    things.complete("id-1");
    await calendar.pass();
    expect(google.allEvents()).toEqual([]);
    expect(read(entry.path)).not.toContain("calendar:");
  });

  test("a change of the Thing's time made by hand changes the event", async () => {
    const { things, calendar, google } = setup();
    narrow(things);
    await calendar.pass();
    things.edit("id-1", { finishDate: at(16) });
    await calendar.pass();
    expect(google.allEvents()[0]?.end).toEqual({ at: "2026-12-21T16:00:00+01:00" });
  });

  test("with Eva's calendar deleted, the next pass creates it again with its events", async () => {
    const { things, calendar, google } = setup();
    narrow(things);
    await calendar.pass();
    google.calendars.clear();
    await calendar.pass();
    const [calendarId] = [...google.calendars.keys()];
    expect(google.calendars.size).toBe(1);
    expect(calendarId).not.toBe("cal-1");
    expect(google.allEvents().map((event) => event.title)).toEqual(["Dentist"]);
    expect((JSON.parse(read(calendarStateFile)) as { calendarId: string }).calendarId).toBe(calendarId ?? "");
  });

  test("an event of a Thing that is gone is deleted, and a waiting link is adopted", async () => {
    const setupResult = setup();
    const { things, calendar, google } = setupResult;
    narrow(things);
    narrow(things, "Gone");
    await calendar.pass();
    rmSync(join(vault, "Life/Things/Gone.thing.md"));
    // A link that had to wait for a turn: the next pass finds the event by the Thing's id.
    setupResult.blockWrites = true;
    narrow(things, "Waiting");
    setupResult.blockWrites = false;
    await calendar.pass();
    expect(google.allEvents().map((event) => event.title)).toEqual(["Dentist", "Waiting"]);
  });

  test("a write that must wait leaves the link for the next pass, with no second event", async () => {
    const setupResult = setup();
    const { things, calendar, google } = setupResult;
    const entry = narrow(things);
    setupResult.blockWrites = true;
    await calendar.pass();
    expect(read(entry.path)).not.toContain("calendar:");
    setupResult.blockWrites = false;
    await calendar.pass();
    expect(google.allEvents()).toHaveLength(1);
    expect(read(entry.path)).toContain("calendar:");
  });

  test("another Google account gets its own calendar", async () => {
    const { things, calendar, google } = setup();
    narrow(things);
    await calendar.pass();
    google.email = "other@example.com";
    await calendar.pass();
    expect(google.calendars.size).toBe(2);
  });

  test("a failure of Google is reported, and a pass that works clears it", async () => {
    const { things, calendar, google, failures } = setup();
    narrow(things);
    google.createEvent = () => Promise.reject(new Error("Google refused (HTTP 500)."));
    await calendar.pass();
    expect(failures.at(-1)).toContain("HTTP 500");
    google.createEvent = FakeCalendar.prototype.createEvent.bind(google);
    await calendar.pass();
    expect(failures.at(-1)).toBeNull();
  });
});

describe("with no right to write", () => {
  test("Eva creates no event and tells the person, only when a narrow Thing exists", async () => {
    const { things, calendar, google, offs } = setup();
    google.accessState = "readOnly";
    await calendar.pass();
    expect(offs).toEqual([]);
    narrow(things);
    await calendar.pass();
    expect(offs).toEqual([1]);
    expect(google.calls).toEqual([]);
    expect(calendar.canWrite).toBe(false);
  });

  test("startsBetween gives the narrow Things that start in the window", () => {
    const { things, calendar } = setup();
    narrow(things, "Dentist", 10, 14);
    narrow(things, "Later", 12, 14);
    const from = new Date(at(10).microsecondsSinceEpoch / 1000 - 60_000);
    const to = new Date(at(10).microsecondsSinceEpoch / 1000);
    expect(calendar.startsBetween(from, to).map(({ thing }) => thing.name)).toEqual(["Dentist"]);
  });
});

describe("a change of the Thing by Eva", () => {
  test("changes the event at once", async () => {
    const { things, calendar, google } = setup();
    narrow(things);
    await calendar.pass();
    const edited = things.edit("id-1", { startDate: at(11) });
    await calendar.changed(edited);
    expect(google.allEvents()[0]?.start).toEqual({ at: "2026-12-21T11:00:00+01:00" });
  });

  test("with no calendar yet, runs the whole pass", async () => {
    const { things, calendar, google } = setup();
    const entry = narrow(things);
    await calendar.changed(entry);
    expect(google.calls).toEqual(["calendar Eva", "create Dentist"]);
  });
});

describe("an event edited in Google Calendar", () => {
  async function edited(change: Partial<CalendarEventCopy>): Promise<Setup & { readonly eventId: string }> {
    const result = setup();
    narrow(result.things);
    await result.calendar.pass();
    const eventId = result.google.allEvents()[0]?.id ?? "";
    result.google.edit(eventId, change);
    await result.calendar.pass();
    return { ...result, eventId };
  }

  test("moves the Thing to the event's time, with one notice and no question (#1438)", async () => {
    const { asked, google, things, notices, calendar, eventId } = await edited({
      start: { at: "2026-12-21T11:00:00+01:00" },
      end: { at: "2026-12-21T15:00:00+01:00" },
    });
    expect(asked.size).toBe(0);
    expect(things.get("id-1").thing.startDate?.hour).toBe(11);
    expect(things.get("id-1").thing.finishDate?.hour).toBe(15);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('"Dentist"');
    const event = google.allEvents()[0];
    expect(event?.id).toBe(eventId);
    expect(read(things.get("id-1").path)).toContain(`etag: '${event?.etag ?? ""}'`);
    await calendar.pass();
    expect(notices).toHaveLength(1);
    expect(google.calls.filter((call) => call.startsWith("change"))).toEqual([]);
  });

  test("a new title becomes the Thing's name", async () => {
    const { things } = await edited({ title: "Dentist, room 2" });
    expect(things.get("id-1").thing.name).toBe("Dentist, room 2");
  });

  test("a blank title changes nothing in the Thing, tells nothing, and comes back in the event", async () => {
    const { things, google, notices } = await edited({ title: "" });
    expect(things.get("id-1").thing.name).toBe("Dentist");
    expect(notices).toEqual([]);
    expect(google.allEvents()[0]?.title).toBe("Dentist");
  });

  test("an event made wider than 24 hours changes the Thing, which then loses its event", async () => {
    const { things, google, asked } = await edited({ end: { at: "2026-12-23T10:00:00+01:00" } });
    expect(things.get("id-1").thing.finishDate?.day).toBe(23);
    expect(google.allEvents()).toEqual([]);
    expect(read(things.get("id-1").path)).not.toContain("calendar:");
    expect(asked.size).toBe(0);
  });

  test("an all-day event applies as days in the person's zone", async () => {
    const { google, things } = await edited({ start: { day: "2026-12-22" }, end: { day: "2026-12-23" } });
    expect(things.get("id-1").thing.startDate?.day).toBe(22);
    expect(things.get("id-1").thing.startDate?.hour).toBe(0);
    // Google ends the day at the next midnight: the Thing ends a minute before, so it keeps its event.
    expect(things.get("id-1").thing.finishDate?.hour).toBe(23);
    expect(google.allEvents()).toHaveLength(1);
    expect(google.allEvents()[0]?.start).toEqual({ at: "2026-12-22T00:00:00+01:00" });
  });

  test("an edit that keeps the title and the time changes nothing and tells nothing", async () => {
    const { things, google, asked, notices } = await edited({});
    expect(asked.size).toBe(0);
    expect(notices).toEqual([]);
    expect(read(things.get("id-1").path)).toContain(`etag: '${google.allEvents()[0]?.etag ?? ""}'`);
  });

  test("when Eva changed the Thing too, the Thing wins, and Eva says so", async () => {
    const { things, calendar, google, notices } = setup();
    narrow(things);
    await calendar.pass();
    google.edit(google.allEvents()[0]?.id ?? "", { start: { at: "2026-12-21T12:00:00+01:00" } });
    await calendar.changed(things.edit("id-1", { finishDate: at(16) }));
    expect(things.get("id-1").thing.startDate?.hour).toBe(10);
    expect(google.allEvents()[0]?.start).toEqual({ at: "2026-12-21T10:00:00+01:00" });
    expect(google.allEvents()[0]?.end).toEqual({ at: "2026-12-21T16:00:00+01:00" });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("kept the Thing");
  });

  test("a change of the Thing that lands during the pass wins over the event", async () => {
    const { things, calendar, google, notices } = setup();
    narrow(things, "Dentist");
    await calendar.pass();
    google.edit(google.allEvents()[0]?.id ?? "", { start: { at: "2026-12-21T12:00:00+01:00" } });
    narrow(things, "Another");
    google.onCreate = () => {
      google.onCreate = null;
      things.edit("id-1", { finishDate: at(16) });
    };
    await calendar.pass();
    expect(things.get("id-1").thing.startDate?.hour).toBe(10);
    expect(things.get("id-1").thing.finishDate?.hour).toBe(16);
    expect(google.allEvents().find((event) => event.thingId === "id-1")?.start).toEqual({
      at: "2026-12-21T10:00:00+01:00",
    });
    expect(notices.at(-1)).toContain("kept the Thing");
  });

  test("a change that must wait for a turn is applied by the next pass", async () => {
    const result = setup();
    narrow(result.things);
    await result.calendar.pass();
    result.google.edit(result.google.allEvents()[0]?.id ?? "", { start: { at: "2026-12-21T12:00:00+01:00" } });
    result.blockWrites = true;
    await result.calendar.pass();
    expect(result.things.get("id-1").thing.startDate?.hour).toBe(10);
    expect(result.notices).toEqual([]);
    expect(result.google.allEvents()[0]?.start).toEqual({ at: "2026-12-21T12:00:00+01:00" });
    result.blockWrites = false;
    await result.calendar.pass();
    expect(result.things.get("id-1").thing.startDate?.hour).toBe(12);
    expect(result.notices).toHaveLength(1);
  });
});

describe("an event deleted in Google Calendar", () => {
  async function deleted(): Promise<Setup> {
    const result = setup();
    narrow(result.things);
    await result.calendar.pass();
    result.google.calendars.get("cal-1")?.clear();
    await result.calendar.pass();
    return result;
  }

  test("makes Eva ask, and change neither side", async () => {
    const { asked, google, things } = await deleted();
    expect([...asked.keys()]).toEqual(["thing_calendar:id-1"]);
    expect(asked.get("thing_calendar:id-1")).toContain("deleted");
    expect(google.allEvents()).toEqual([]);
    expect(things.get("id-1").thing.startDate?.hour).toBe(10);
  });

  test("a Thing file that goes away takes its question with it, and a broken file keeps it (#1512)", async () => {
    const { asked, calendar, things } = await deleted();
    const file = join(vault, things.get("id-1").path);
    writeFileSync(file, "---\nid: id-1\nstartDate: not a date\n---\n");
    await calendar.pass();
    expect(asked.size).toBe(1);
    rmSync(file);
    await calendar.pass();
    expect(asked.size).toBe(0);
  });

  test("restore: Eva creates the event again", async () => {
    const { asked, calendar, google, things } = await deleted();
    await calendar.answer("id-1", "restore");
    expect(google.allEvents().map((event) => event.title)).toEqual(["Dentist"]);
    expect(read(things.get("id-1").path)).toContain(`eventId: ${google.allEvents()[0]?.id ?? ""}`);
    expect(asked.size).toBe(0);
    await calendar.pass();
    expect(asked.size).toBe(0);
  });

  test("complete: the Thing is done, with no event", async () => {
    const { asked, calendar, google, things } = await deleted();
    await calendar.answer("id-1", "complete");
    expect(things.get("id-1").thing.completionDates).toHaveLength(1);
    expect(google.allEvents()).toEqual([]);
    expect(read(things.get("id-1").path)).not.toContain("calendar:");
    expect(asked.size).toBe(0);
  });

  test("clear: the Thing loses its start and its finish, with no event", async () => {
    const { asked, calendar, google, things } = await deleted();
    await calendar.answer("id-1", "clear");
    expect(things.get("id-1").thing.startDate).toBeNull();
    expect(things.get("id-1").thing.finishDate).toBeNull();
    expect(google.allEvents()).toEqual([]);
    expect(asked.size).toBe(0);
  });

  test("a deleted calendar asks nothing after a change by Eva: she creates it again", async () => {
    const { things, calendar, google, asked } = setup();
    narrow(things);
    await calendar.pass();
    google.calendars.clear();
    await calendar.changed(things.edit("id-1", { name: "Dentist again" }));
    expect(asked.size).toBe(0);
    expect(google.allEvents().map((event) => event.title)).toEqual(["Dentist again"]);
  });

  test("an event of Eva's calendar that names the Thing is linked, with no question", async () => {
    const { things, calendar, google, asked } = setup();
    narrow(things);
    await calendar.pass();
    const old = google.allEvents()[0];
    if (old === undefined) throw new Error("No event.");
    google.calendars.get("cal-1")?.delete(old.id);
    google.calendars.get("cal-1")?.set("ev-new", { ...old, id: "ev-new" });
    await calendar.pass();
    expect(asked.size).toBe(0);
    expect(google.allEvents().map((event) => event.id)).toEqual(["ev-new"]);
    expect(read(things.get("id-1").path)).toContain("eventId: ev-new");
  });

  test("a change of the Thing by Eva also asks", async () => {
    const { things, calendar, google, asked } = setup();
    narrow(things);
    await calendar.pass();
    google.calendars.get("cal-1")?.clear();
    await calendar.changed(things.edit("id-1", { name: "Dentist again" }));
    expect([...asked.keys()]).toEqual(["thing_calendar:id-1"]);
    expect(google.allEvents()).toEqual([]);
  });
});

test("a file with no id gets one before its event", async () => {
  const { calendar, google } = setup();
  mkdirSync(dirname(join(vault, "Life/Things/Bare.thing.md")), { recursive: true });
  writeFileSync(
    join(vault, "Life/Things/Bare.thing.md"),
    "---\nstartDate: 2026-12-21T10:00:00+01:00\nfinishDate: 2026-12-21T11:00:00+01:00\n---\n",
  );
  await calendar.pass();
  expect(google.allEvents()[0]?.thingId).toBe("id-1");
  expect(existsSync(join(vault, calendarStateFile))).toBe(true);
});

test("an event stays after its finish passed, and goes when the Thing is completed later", async () => {
  const { things, calendar, google } = setup();
  narrow(things);
  await calendar.pass();
  now = new Date("2026-12-22T09:00:00Z");
  await calendar.pass();
  expect(google.allEvents()).toHaveLength(1);
  things.complete("id-1");
  await calendar.pass();
  expect(google.allEvents()).toEqual([]);
});

test("a new hub finds Eva's calendar through the vault file", async () => {
  const first = setup();
  narrow(first.things);
  await first.calendar.pass();
  const second = setup();
  second.google.calendars.set("cal-1", first.google.calendars.get("cal-1") ?? new Map<string, CalendarEventCopy>());
  await second.calendar.pass();
  expect(second.google.calls).toEqual([]);
});

test("a pass with a failure deletes no event", async () => {
  const { things, calendar, google, failures } = setup();
  narrow(things);
  await calendar.pass();
  google.event = () => Promise.reject(new Error("unused"));
  google.changeEvent = () => Promise.reject(new Error("Google refused (HTTP 503)."));
  things.edit("id-1", { finishDate: at(15) });
  narrow(things, "Other");
  google.createEvent = () => Promise.reject(new Error("Google refused (HTTP 503)."));
  await calendar.pass();
  expect(google.allEvents()).toHaveLength(1);
  expect(failures.at(-1)).toContain("HTTP 503");
});

test("an answer about a Thing that is gone closes the question", async () => {
  const { calendar, asked } = setup();
  asked.set("thing_calendar:gone", "question");
  await calendar.answer("gone", "restore");
  expect(asked.size).toBe(0);
});

describe("a write that waits for a turn", () => {
  test("Eva's own change of the event asks nothing later", async () => {
    const setupResult = setup();
    const { things, calendar, google, asked } = setupResult;
    narrow(things);
    await calendar.pass();
    setupResult.blockWrites = true;
    things.edit("id-1", { finishDate: at(15) });
    await calendar.pass();
    things.edit("id-1", { finishDate: at(16) });
    await calendar.pass();
    expect(asked.size).toBe(0);
    expect(google.allEvents()[0]?.end).toEqual({ at: "2026-12-21T16:00:00+01:00" });
    setupResult.blockWrites = false;
    await calendar.pass();
    expect(read(things.get("id-1").path)).toContain(`etag: '${google.allEvents()[0]?.etag ?? ""}'`);
  });

  test("two changes of a new Thing make one event", async () => {
    const setupResult = setup();
    const { things, calendar, google } = setupResult;
    narrow(things);
    await calendar.pass();
    const second = narrow(things, "Second");
    setupResult.blockWrites = true;
    await calendar.changed(second);
    await calendar.changed(things.edit(second.path, { finishDate: at(13) }));
    expect(google.allEvents().filter((event) => event.title === "Second")).toHaveLength(1);
  });

  test("an answer that cannot write says so", async () => {
    const setupResult = setup();
    const { things, calendar, google } = setupResult;
    narrow(things);
    await calendar.pass();
    google.calendars.get("cal-1")?.clear();
    await calendar.pass();
    setupResult.blockWrites = true;
    let code = "";
    await calendar.answer("id-1", "complete").catch((error: unknown) => (code = (error as { code: string }).code));
    expect(code).toBe("thing_busy");
  });
});

test("a fraction of a second in the Thing rewrites no event", async () => {
  const { things, calendar, google } = setup();
  things.create({ name: "Exact", fields: { startDate: at(10).add(500_000), finishDate: at(14) } });
  await calendar.pass();
  google.edit(google.allEvents()[0]?.id ?? "", { start: { at: "2026-12-21T10:00:00+01:00" } });
  const calls = google.calls.length;
  await calendar.pass();
  expect(google.calls).toHaveLength(calls);
});

test("a waiting link gives way to a file that another hub changed", async () => {
  const setupResult = setup();
  const { things, calendar, google } = setupResult;
  narrow(things);
  await calendar.pass();
  setupResult.blockWrites = true;
  things.edit("id-1", { finishDate: at(15) });
  await calendar.pass();
  // Another hub writes its own event into the file meanwhile.
  const other = google.allEvents()[0];
  things.setHeaderData("id-1", "calendar", { eventId: other?.id ?? "", etag: other?.etag ?? "" });
  setupResult.blockWrites = false;
  await calendar.changed(things.get("id-1"));
  expect(google.allEvents()).toHaveLength(1);
});
