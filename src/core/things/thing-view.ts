/**
 * The view of a Thing for a front end, and the due-soon rule (D15 of the milestone "Things inside Eva"). Plain code:
 * the command line, the web app and the morning briefing show the same states.
 */
import type { ThingBlockReason } from "./engine/models.ts";
import { ThingLookup } from "./engine/thing.ts";
import { duration, inMinutes, type Duration, type ZonedDate } from "./engine/zoned-date.ts";
import { scheduleWindowText } from "./schedule-text.ts";
import type { ThingEntry } from "./thing-scan.ts";
import { dateToFileText, durationToFileText, importanceToFile } from "./thing-values.ts";
import type { ThingsOverview } from "./things-service.ts";

/** The states that a list can ask for, with the names of the original command line. */
export const thingStateFilters = [
  "ready",
  "blocked",
  "not-started",
  "ongoing",
  "temporarily-finished",
  "fully-finished",
  "deleted",
  "all",
] as const;
export type ThingStateFilter = (typeof thingStateFilters)[number];

export type ThingCompletion = "notStarted" | "ongoing" | "temporarilyFinished" | "fullyFinished";

export interface ThingDependencyView {
  readonly thingId: string;
  /** Null when no Thing has this id: the dependency then counts as done. */
  readonly name: string | null;
  readonly path: string | null;
  readonly completionCriteria: string;
  readonly completed: boolean;
}

/** A Thing as a front end shows it. Each date is in the person's zone, with its offset, as in the files. */
export interface ThingView {
  readonly id: string;
  readonly path: string;
  /** The folder that is its group: the project or the case folder, else the folder of the file. */
  readonly folder: string;
  readonly name: string | null;
  readonly description: string | null;
  /** A level name, or a number from 0 to 1 that is no level. */
  readonly importance: string | number;
  readonly durationMin: string;
  readonly durationMax: string;
  readonly durationMinMinutes: number;
  readonly durationMaxMinutes: number;
  /** Whether it can be done now, in the time left in the session. */
  readonly state: "ready" | "blocked";
  readonly blockReason: ThingBlockReason | null;
  readonly completion: ThingCompletion;
  readonly deleted: boolean;
  readonly active: boolean;
  readonly needs: readonly string[];
  /** The Needs of it that the session marks as not met now. */
  readonly unmetNeeds: readonly string[];
  readonly dependencies: readonly ThingDependencyView[];
  readonly startDate: string | null;
  readonly finishDate: string | null;
  /** One text per window, such as `mon,tue 09:00-17:00`. */
  readonly weeklySchedule: readonly string[];
  readonly repetitions: number;
  readonly repetitionsUnit: string;
  readonly wait: number;
  readonly waitUnit: string;
  readonly completionDates: readonly string[];
  readonly lastRejection: string | null;
  /** The next time that a repeating Thing can be done, when that is in the future. */
  readonly nextExecutionDate: string | null;
}

const dateText = (date: ZonedDate | null, zone: string): string | null =>
  date === null ? null : dateToFileText(date.inZone(zone));

/**
 * With no session, the time sets no limit (#1452). The original gives zero time and blocks every Thing, but then a
 * list says nothing useful. The engine needs a length, so one year stands for "no limit".
 */
const noSessionLimit = duration({ days: 365 });

/**
 * The view of [entry], one of the entries of [overview]. Its state is for [availableTime], else for the time left in the
 * session, else for no time limit. So every screen and `eva things` show one state at one moment (#1452).
 */
export function viewThing(overview: ThingsOverview, entry: ThingEntry, availableTime?: Duration): ThingView {
  const { thing } = entry;
  const { now, zone } = overview;
  const lookup = new ThingLookup(overview.things);
  const time = availableTime ?? (overview.remaining > 0 ? overview.remaining : noSessionLimit);
  const blockReason = thing.blockReason(now, now.add(time), overview.things, lookup);
  const unmet = overview.session.unmetNeeds.map((need) => need.trim().toLowerCase());
  const nextExecution = thing.nextExecutionDate(now);
  const id = thing.id ?? "";
  return {
    id,
    path: entry.path,
    folder: thing.groupId,
    name: thing.name,
    description: thing.description,
    importance: importanceToFile(thing.importance),
    durationMin: durationToFileText(thing.durationMin),
    durationMax: durationToFileText(thing.durationMax),
    durationMinMinutes: inMinutes(thing.durationMin),
    durationMaxMinutes: inMinutes(thing.durationMax),
    state: blockReason === null ? "ready" : "blocked",
    blockReason,
    completion: completionOf(entry, now),
    deleted: thing.deletionDate !== null,
    active: overview.session.activeThing !== null && overview.session.activeThing === id,
    needs: thing.needs,
    unmetNeeds: thing.needs.filter((need) => unmet.includes(need.trim().toLowerCase())),
    dependencies: thing.dependencies.map((dependency) => {
      const required = lookup.requiredBy(dependency);
      const requiredEntry = overview.entries.find((other) => other.thing.id === dependency.thingId);
      return {
        thingId: dependency.thingId,
        name: required?.name ?? null,
        path: requiredEntry?.path ?? null,
        completionCriteria: dependency.completionCriteria,
        completed: dependency.isCompleted(required, now),
      };
    }),
    startDate: dateText(thing.startDate, zone),
    finishDate: dateText(thing.finishDate, zone),
    weeklySchedule: (thing.weeklySchedule?.list ?? []).map(scheduleWindowText),
    repetitions: thing.repetitions,
    repetitionsUnit: thing.repetitionsUnit,
    wait: thing.wait,
    waitUnit: thing.waitUnit,
    completionDates: thing.completionDates.map((date) => dateText(date, zone) ?? ""),
    lastRejection: dateText(thing.lastRejection, zone),
    nextExecutionDate: nextExecution?.isAfter(now) === true ? dateText(nextExecution, zone) : null,
  };
}

function completionOf({ thing }: ThingEntry, now: ZonedDate): ThingCompletion {
  if (thing.fullyFinished(now)) return "fullyFinished";
  if (thing.temporallyFinished(now)) return "temporarilyFinished";
  if (thing.ongoing(now)) return "ongoing";
  return "notStarted";
}

/**
 * True when the person can do [view] now: the engine finds no block, and the session meets each of its Needs. The
 * engine knows no Need, so the lists add them, as the row of a Thing says (#1452).
 */
export const isReady = (view: ThingView): boolean => view.state === "ready" && view.unmetNeeds.length === 0;

/** True when [view] belongs in a list that asks for [filter]. No filter means every Thing that is not deleted. */
export function matchesState(view: ThingView, filter: ThingStateFilter | null): boolean {
  if (filter === "all") return true;
  if (filter === "deleted") return view.deleted;
  if (view.deleted) return false;
  switch (filter) {
    case null:
      return true;
    case "ready":
      return isReady(view);
    case "blocked":
      return !isReady(view);
    case "not-started":
      return view.completion === "notStarted";
    case "ongoing":
      return view.completion === "ongoing";
    case "temporarily-finished":
      return view.completion === "temporarilyFinished";
    case "fully-finished":
      return view.completion === "fullyFinished";
  }
}

export interface DueSoonThing {
  readonly entry: ThingEntry;
  /** Calendar days in the person's zone from today to the finish day. Below 0 when the finish has passed. */
  readonly daysLeft: number;
  /** True on the day that its start passes. */
  readonly startDay: boolean;
}

/**
 * The Things that the person must hear about today (D15), the closest finish first. A Thing shows when its days left
 * are a Fibonacci number (0, 1, 2, 3, 5, 8, 13, ...), or below 0 while it is not done. It stays hidden until its start day,
 * and always shows on that day. Never a fully finished or a deleted Thing, or one with no finish.
 * Plain code: the date alone decides.
 */
export function dueSoon(entries: readonly ThingEntry[], now: ZonedDate): DueSoonThing[] {
  const today = dayNumber(now);
  const due: DueSoonThing[] = [];
  for (const entry of entries) {
    const { thing } = entry;
    if (thing.finishDate === null || thing.deletionDate !== null || thing.fullyFinished(now)) continue;
    const startDay = thing.startDate === null ? null : dayNumber(thing.startDate.inZone(now.zone));
    if (startDay !== null && startDay > today) continue;
    const daysLeft = daysBetween(now, thing.finishDate);
    if (daysLeft < 0 || isFibonacci(daysLeft) || startDay === today)
      due.push({ entry, daysLeft, startDay: startDay === today });
  }
  return due.sort((a, b) => a.daysLeft - b.daysLeft);
}

/** The number of the calendar day of [date], in its own zone. */
function dayNumber(date: ZonedDate): number {
  return Date.UTC(date.year, date.month - 1, date.day) / 86_400_000;
}

function isFibonacci(value: number): boolean {
  let [a, b] = [0, 1];
  while (a < value) [a, b] = [b, a + b];
  return a === value;
}

/** Calendar days in the zone of [now] from its day to the day of [date]. Below 0 when that day has passed. */
export function daysBetween(now: ZonedDate, date: ZonedDate): number {
  return dayNumber(date.inZone(now.zone)) - dayNumber(now);
}
