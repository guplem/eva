/**
 * The Google Calendar events of the person's Things (#1414). A Thing with less than 24 hours between its start and
 * its finish gets an event in Eva's own calendar, with an alert at its start. The Thing is the truth, and the
 * event is a copy, so the sync goes one way. The header of the Thing keeps the event ID and the event's `etag` under the `calendar` key.
 *
 * Plain code, no AI turn. Eva syncs one Thing at once when she changes it, and every Thing in a periodic pass, which
 * also covers a file edited by hand and an event edited in the calendar. A new `etag` with a new title or time means
 * that a person edited the event: Eva then asks whether to apply the change to the Thing or to restore the event.
 */
import { join } from "node:path";
import { EvaError, isEvaError } from "../../shared/errors.ts";
import { readJsonTolerant, writeFileAtomic } from "../../shared/files.ts";
import type { Thing } from "./engine/thing.ts";
import { ZonedDate } from "./engine/zoned-date.ts";
import { dateToFileText } from "./thing-values.ts";
import type { ThingEntry } from "./thing-scan.ts";
import type { ThingChanges, ThingsService } from "./things-service.ts";

/** The header key of the event of a Thing. */
export const calendarKey = "calendar";
/** The vault file that names Eva's calendar, so a new hub finds the same one. */
export const calendarStateFile = ".eva/things-calendar.json";
/** The name of the calendar that Eva creates. The person can rename it: Eva finds it by its ID. */
export const calendarName = "Eva";
/** The default interval of Eva's work, a setting of the person in #1415. The runner of #1415 can call `pass` instead of its own timer. */
export const calendarPassMs = 10 * 60_000;
/** The key of the question about an edited event. The id follows it. */
export const calendarQuestionPrefix = "thing_calendar:";

const microsPerDay = 24 * 60 * 60 * 1_000_000;

/** A start or an end of an event: a moment, or a day of an all-day event as Google gives it. */
export type EventMoment = { readonly at: string } | { readonly day: string };

/** An event of Eva's calendar, as Eva reads it. A cancelled event is never one. */
export interface CalendarEventCopy {
  readonly id: string;
  readonly etag: string;
  readonly title: string;
  readonly start: EventMoment;
  /** For an all-day event, the day after the last day, as Google gives it. */
  readonly end: EventMoment;
  /** The id of the Thing that Eva wrote into the event, or null. */
  readonly thingId: string | null;
}

/** What Eva writes into an event. */
export interface CalendarEventData {
  readonly title: string;
  readonly startAt: string;
  readonly endAt: string;
  readonly timeZone: string;
  readonly description: string;
  readonly thingId: string;
}

/** Why Eva cannot write events: "ready" when she can. */
export type CalendarAccess = "ready" | "calendarOff" | "readOnly" | "logIn";

/** Google Calendar, as the sync needs it. Each call throws `google_failed` when Google fails. */
export interface ThingCalendarPort {
  access(): Promise<CalendarAccess>;
  /** The Google account, so another account gets its own calendar. */
  account(): string | null;
  calendarExists(calendarId: string): Promise<boolean>;
  /** Returns the ID of the new calendar. */
  createCalendar(name: string, timeZone: string): Promise<string>;
  events(calendarId: string): Promise<readonly CalendarEventCopy[]>;
  /** Null when the event is gone or cancelled. */
  event(calendarId: string, eventId: string): Promise<CalendarEventCopy | null>;
  createEvent(calendarId: string, data: CalendarEventData): Promise<CalendarEventCopy>;
  /** Null when the event is gone. */
  changeEvent(calendarId: string, eventId: string, data: CalendarEventData): Promise<CalendarEventCopy | null>;
  /** An event that is gone already counts as deleted. */
  deleteEvent(calendarId: string, eventId: string): Promise<void>;
}

/** How the sync reaches the person. */
export interface ThingCalendarAlerts {
  /** Opens the question about an edited event, under `thing_calendar:<id>`. */
  ask(key: string, message: string): void;
  /** Closes the question, with no "resolved" line: the person answered, or nothing is left to ask. */
  close(key: string): void;
  /** The failure of a pass, or null when a pass works. */
  failure(message: string | null): void;
  /** Eva cannot write events: she tells the person once how to turn on the calendar. */
  calendarOff(): void;
}

export interface ThingCalendarOptions {
  readonly vaultPath: string;
  /** The person's Things. */
  readonly things: ThingsService;
  readonly port: ThingCalendarPort;
  readonly timeZone: () => string;
  readonly now: () => Date;
  /**
   * Runs a write in the vault between two sync steps. Null when the write must wait, such as during a turn or a vault
   * upgrade: the next pass writes it.
   */
  readonly write: <T>(work: () => T) => Promise<{ readonly done: T } | null>;
  readonly alerts: ThingCalendarAlerts;
}

interface EventLink {
  readonly eventId: string;
  readonly etag: string;
}

interface CalendarState {
  readonly calendarId: string;
  readonly account: string | null;
}

/** True when the Thing gets an event now: less than 24 hours between start and finish, and not finished. */
export function wantsEvent(thing: Thing, now: ZonedDate): boolean {
  if (thing.deletionDate !== null || thing.startDate === null || thing.finishDate === null) return false;
  const span = thing.finishDate.difference(thing.startDate);
  if (span <= 0 || span >= microsPerDay) return false;
  // Inside the window: the engine ignores a completion before the start, and the past finish alone ends no event.
  const last = thing.finishDate.subtract(1);
  const at = now.isBefore(thing.startDate) ? thing.startDate : now.isAfter(last) ? last : now;
  return !thing.temporallyOrFullyFinished(at);
}

export type CalendarAnswer = "apply" | "restore";

export class ThingCalendar {
  private readonly options: ThingCalendarOptions;
  /** One sync at a time: a pass and the sync of one Thing must not write the same key at once. */
  private queue: Promise<unknown>;
  /** The calendar that this pass uses, also when its file waits for a write. */
  private known: CalendarState | null;
  private lastAccess: CalendarAccess | null;
  /**
   * The link that Eva wrote to Google and could not write into the Thing yet, by Thing id. Null: the event is gone.
   * During a turn the write waits, and without this an own change would look like a person's edit. [base] is the
   * link of the file at that time: a file that another hub or a person changed since then wins.
   */
  private readonly pending: Map<string, { readonly link: EventLink | null; readonly base: EventLink | null }>;

  constructor(options: ThingCalendarOptions) {
    this.options = options;
    this.queue = Promise.resolve();
    this.known = null;
    this.lastAccess = null;
    this.pending = new Map();
  }

  /** False when the last pass found that Eva cannot write events. Null before the first pass. */
  get canWrite(): boolean | null {
    return this.lastAccess === null ? null : this.lastAccess === "ready";
  }

  /** Every Thing and every event of Eva's calendar, in one pass. */
  pass(): Promise<void> {
    return this.serialize(() => this.runPass());
  }

  /** Syncs one Thing at once, after Eva changed it. */
  changed(entry: ThingEntry): Promise<void> {
    return this.serialize(() => this.syncOne(entry));
  }

  /** The person's answer to the question about an edited event. */
  answer(thingId: string, answer: CalendarAnswer): Promise<void> {
    return this.serialize(() => this.runAnswer(thingId, answer));
  }

  /**
   * The Things that would get an event and whose start is after [from] and no later than [to]. Eva alerts at their
   * start herself when she cannot write events.
   */
  startsBetween(from: Date, to: Date): ThingEntry[] {
    const now = this.zoned(this.options.now());
    return this.options.things.list().things.filter(({ thing }) => {
      if (!wantsEvent(thing, now) || thing.startDate === null) return false;
      const start = thing.startDate.microsecondsSinceEpoch / 1000;
      return start > from.getTime() && start <= to.getTime();
    });
  }

  private serialize(work: () => Promise<void>): Promise<void> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async runPass(): Promise<void> {
    const access = await this.access();
    if (access !== "ready") return;
    try {
      const calendarId = await this.calendar();
      const events = await this.options.port.events(calendarId);
      const byId = new Map(events.map((event) => [event.id, event]));
      const byThing = new Map(events.flatMap((event) => (event.thingId === null ? [] : [[event.thingId, event]])));
      const list = this.options.things.list({ includeFinished: true, includeDeleted: true });
      const linked = new Set<string>();
      let failure: string | null = null;
      for (const entry of list.things) {
        try {
          const id = await this.syncEntry(entry, calendarId, (eventId) => Promise.resolve(byId.get(eventId) ?? null), {
            adopt: entry.thing.id === null ? null : (byThing.get(entry.thing.id) ?? null),
          });
          if (id !== null) linked.add(id);
        } catch (error) {
          failure ??= failureMessage(error);
        }
      }
      // A Thing file that is gone has no link to wait for, and no question left.
      const listed = new Set(list.things.map(({ thing }) => thing.id));
      for (const id of this.pending.keys())
        if (!listed.has(id)) {
          this.pending.delete(id);
          this.options.alerts.close(calendarQuestionPrefix + id);
        }
      // An event of a Thing that is gone, or a second event of one Thing. A broken file may still name its event.
      if (list.broken.length === 0 && failure === null)
        for (const event of events)
          if (event.thingId !== null && !linked.has(event.id))
            await this.options.port.deleteEvent(calendarId, event.id);
      this.options.alerts.failure(failure);
    } catch (error) {
      this.options.alerts.failure(failureMessage(error));
    }
  }

  private async syncOne(entry: ThingEntry): Promise<void> {
    if ((await this.access()) !== "ready") return;
    try {
      const state = this.stateOf();
      // With no calendar yet, the pass creates it and every event.
      if (state === null) {
        await this.runPass();
        return;
      }
      await this.syncEntry(
        this.options.things.get(entry.path),
        state.calendarId,
        (eventId) => this.options.port.event(state.calendarId, eventId),
        { adopt: null },
      );
    } catch (error) {
      this.options.alerts.failure(failureMessage(error));
    }
  }

  private async runAnswer(thingId: string, answer: CalendarAnswer): Promise<void> {
    const key = calendarQuestionPrefix + thingId;
    const state = this.stateOf();
    const entry = this.thingOrNull(thingId);
    // A Thing that is gone has nothing left to ask.
    if (entry === null) {
      this.options.alerts.close(key);
      return;
    }
    const link = this.currentLink(entry);
    const event =
      state === null || link === null ? null : await this.options.port.event(state.calendarId, link.eventId);
    if (answer === "apply" && event !== null) {
      const zone = this.options.timeZone();
      const changes: ThingChanges = {
        ...(event.title.trim() === "" ? {} : { name: event.title.trim() }),
        startDate: momentToDate(event.start, zone),
        finishDate: finishOf(event.end, zone),
      };
      const edited = await this.options.write(() => this.options.things.edit(thingId, changes));
      if (edited === null)
        throw new EvaError("thing_busy", "Eva works in the vault now. Answer again when the chat ends.");
    }
    if (state === null) {
      this.options.alerts.close(key);
      await this.runPass();
      return;
    }
    const fresh = this.options.things.get(thingId);
    const freshLink = this.currentLink(fresh);
    // "Restore" rewrites the event from the Thing; after "apply", the event matches and only its etag is stored.
    const known = event === null || freshLink === null ? null : { ...freshLink, etag: event.etag };
    await this.syncEntry(fresh, state.calendarId, (eventId) => this.options.port.event(state.calendarId, eventId), {
      adopt: null,
      link: known,
    });
    this.options.alerts.close(key);
  }

  /**
   * Makes the event of one Thing agree with it. Returns the ID of the event that the Thing links now, or null.
   * [find] reads an event by its ID. [adopt] is an event of Eva's calendar that names this Thing: a write of its
   * link that had to wait. [link] replaces the link of the header, as for an answer.
   */
  private async syncEntry(
    entry: ThingEntry,
    calendarId: string,
    find: (eventId: string) => Promise<CalendarEventCopy | null>,
    choices: { readonly adopt: CalendarEventCopy | null; readonly link?: EventLink | null },
  ): Promise<string | null> {
    const port = this.options.port;
    const now = this.zoned(this.options.now());
    const fileLink = this.linkOf(entry);
    const link = choices.link !== undefined ? choices.link : this.currentLink(entry);
    const key = calendarQuestionPrefix + (entry.thing.id ?? "");
    if (!wantsEvent(entry.thing, now)) {
      if (link !== null) await port.deleteEvent(calendarId, link.eventId);
      await this.storeLink(entry, fileLink, null);
      this.options.alerts.close(key);
      return null;
    }
    // The event names the Thing by its id, so the file needs a real id first.
    const stored = entry.storedId
      ? entry
      : await this.options.write(() => this.options.things.withStoredId(entry.path));
    if (stored === null) return link?.eventId ?? null;
    const thing = "done" in stored ? stored.done : stored;
    const data = this.eventData(thing);
    const event = link === null ? choices.adopt : await find(link.eventId);
    // A person who edited the title or the time: Eva asks, and changes neither side until the answer.
    if (link !== null && event !== null && event.etag !== link.etag && !matches(event, data, this.options.timeZone())) {
      this.options.alerts.ask(key, questionOf(thing.thing.name ?? "", event.title));
      return event.id;
    }
    let written = event;
    if (written !== null && !matches(written, data, this.options.timeZone()))
      written = await port.changeEvent(calendarId, written.id, data);
    // A missing event, also of a calendar that was deleted, is built again: the Thing is the truth.
    written ??= await port.createEvent(calendarId, data);
    await this.storeLink(thing, fileLink, { eventId: written.id, etag: written.etag });
    this.options.alerts.close(key);
    return written.id;
  }

  /** Writes [link] into the Thing when the file holds another one. A write that must wait is kept in memory. */
  private async storeLink(entry: ThingEntry, fileLink: EventLink | null, link: EventLink | null): Promise<void> {
    const id = entry.thing.id;
    if (id === null) return;
    if (sameLink(fileLink, link)) {
      this.pending.delete(id);
      return;
    }
    const written = await this.options.write(() =>
      this.options.things.setHeaderData(
        entry.path,
        calendarKey,
        link === null ? null : { eventId: link.eventId, etag: link.etag },
      ),
    );
    if (written === null) this.pending.set(id, { link, base: fileLink });
    else this.pending.delete(id);
  }

  private async access(): Promise<CalendarAccess> {
    const access = await this.options.port.access().catch((error: unknown) => {
      this.options.alerts.failure(failureMessage(error));
      return null;
    });
    if (access === null) return "logIn";
    this.lastAccess = access;
    if (access !== "ready") {
      // Only a person with a narrow Thing needs to hear it.
      const now = this.zoned(this.options.now());
      if (this.options.things.list().things.some(({ thing }) => wantsEvent(thing, now)))
        this.options.alerts.calendarOff();
      this.options.alerts.failure(null);
    }
    return access;
  }

  /** The ID of Eva's calendar. Eva creates it when it is missing, and finds it by its ID: the person can rename it. */
  private async calendar(): Promise<string> {
    const port = this.options.port;
    const state = this.stateOf();
    if (state !== null && (await port.calendarExists(state.calendarId))) {
      await this.saveState(state);
      return state.calendarId;
    }
    const created = {
      calendarId: await port.createCalendar(calendarName, this.options.timeZone()),
      account: port.account(),
    };
    this.known = created;
    await this.saveState(created);
    return created.calendarId;
  }

  /** The calendar of this Google account, from memory or from the vault file. Null when there is none. */
  private stateOf(): CalendarState | null {
    const account = this.options.port.account();
    const read = readJsonTolerant(join(this.options.vaultPath, calendarStateFile));
    const value = read.ok ? (read.value as Partial<CalendarState> | null) : null;
    const saved =
      typeof value?.calendarId === "string" && value.calendarId !== ""
        ? { calendarId: value.calendarId, account: typeof value.account === "string" ? value.account : null }
        : null;
    const state = this.known ?? saved;
    return state !== null && state.account === account ? state : null;
  }

  /** Writes the vault file when it does not name [state] yet. */
  private async saveState(state: CalendarState): Promise<void> {
    const path = join(this.options.vaultPath, calendarStateFile);
    const read = readJsonTolerant(path);
    const saved = read.ok ? (read.value as Partial<CalendarState> | null) : null;
    if (saved?.calendarId === state.calendarId && saved.account === state.account) return;
    await this.options.write(() => {
      writeFileAtomic(path, `${JSON.stringify(state, null, 2)}\n`);
    });
  }

  private thingOrNull(reference: string): ThingEntry | null {
    try {
      return this.options.things.get(reference);
    } catch (error) {
      if (isEvaError(error, "thing_not_found")) return null;
      throw error;
    }
  }

  /** The link that Eva wrote last: the one that waits in memory, else the one of the file. */
  private currentLink(entry: ThingEntry): EventLink | null {
    const id = entry.thing.id;
    const fileLink = this.linkOf(entry);
    const known = id === null ? undefined : this.pending.get(id);
    if (known === undefined || id === null) return fileLink;
    if (sameLink(known.base, fileLink)) return known.link;
    this.pending.delete(id);
    return fileLink;
  }

  private linkOf(entry: ThingEntry): EventLink | null {
    const value = this.options.things.headerData(entry.path, calendarKey) as Partial<EventLink> | null | undefined;
    if (typeof value !== "object" || value === null) return null;
    const { eventId, etag } = value;
    return typeof eventId === "string" && eventId !== "" && typeof etag === "string" ? { eventId, etag } : null;
  }

  private eventData(entry: ThingEntry): CalendarEventData {
    const { thing } = entry;
    const zone = this.options.timeZone();
    return {
      title: thing.name ?? "",
      startAt: dateToFileText(required(thing.startDate).inZone(zone)),
      endAt: dateToFileText(required(thing.finishDate).inZone(zone)),
      timeZone: zone,
      description: `Eva made this event from the Thing ${entry.path}. Change the Thing, not the event.`,
      thingId: thing.id ?? "",
    };
  }

  private zoned(date: Date): ZonedDate {
    return ZonedDate.fromMicroseconds(date.getTime() * 1000, this.options.timeZone());
  }
}

/** True when the event has the title and the time that the Thing gives it. */
function matches(event: CalendarEventCopy, data: CalendarEventData, zone: string): boolean {
  return (
    event.title === data.title &&
    sameSecond(momentToDate(event.start, zone), data.startAt) &&
    sameSecond(momentToDate(event.end, zone), data.endAt)
  );
}

/** A moment of an event in the person's zone. A day is its start in that zone. */
export function momentToDate(moment: EventMoment, zone: string): ZonedDate {
  if ("at" in moment) return ZonedDate.fromMicroseconds(Date.parse(moment.at) * 1000, zone);
  const [year, month, day] = moment.day.split("-").map(Number);
  return ZonedDate.of(zone, year ?? 1970, month ?? 1, day ?? 1);
}

function questionOf(thingName: string, eventTitle: string): string {
  const title = eventTitle.trim() === "" ? thingName : eventTitle;
  return `Someone changed the event "${title}" in Google Calendar. Apply the change to the Thing "${thingName}", or restore the event?`;
}

function failureMessage(error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  return `Eva could not update the calendar events of the Things: ${reason}`;
}

/** A date that `wantsEvent` checked already. */
function required(date: ZonedDate | null): ZonedDate {
  if (date === null) throw new Error("A Thing with an event has a start and a finish.");
  return date;
}

/**
 * The finish of a Thing from the end of an event. Google ends an all-day event at the start of the next day, which
 * would make a window of a whole day: the Thing then ends a minute before, so one day keeps its event.
 */
function finishOf(end: EventMoment, zone: string): ZonedDate {
  const date = momentToDate(end, zone);
  return "day" in end ? date.subtract(60_000_000) : date;
}

/** Google keeps whole seconds, so a fraction of a second in the Thing must not count as a change. */
function sameSecond(date: ZonedDate, text: string): boolean {
  return Math.floor(date.microsecondsSinceEpoch / 1_000_000) === Math.floor(Date.parse(text) / 1000);
}

function sameLink(first: EventLink | null, second: EventLink | null): boolean {
  return first?.eventId === second?.eventId && first?.etag === second?.etag;
}
