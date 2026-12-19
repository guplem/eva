/**
 * The stored JSON form of the original: what its mapper reads and writes. The mutations return fields in this
 * form. Dates are UTC ISO texts, durations are whole microseconds, enums are integers, and sets are lists.
 */
import {
  enumOf,
  finishedStatusValues,
  groupAvoidanceTypeValues,
  timePeriodValues,
  type FinishedStatus,
  type GroupAvoidanceType,
  type TimePeriod,
} from "./models.ts";
import { DayTime, DayTimeFrame, WeekSchedule, WeeklySchedule } from "./schedule.ts";
import { Dependency, Thing, type ThingFields } from "./thing.ts";
import { ThingsUser } from "./user.ts";
import { dartRound, dartTrim } from "./dart.ts";
import { parseStoredDate, type Duration, type ZonedDate } from "./zoned-date.ts";

export type StoredValue = string | number | boolean | null | StoredValue[] | { [key: string]: StoredValue };
export type StoredMap = Record<string, StoredValue>;

const storedDate = (date: ZonedDate | null): string | null => (date === null ? null : date.toStoredText());

export function weekScheduleToMap(entry: WeekSchedule): StoredMap {
  return {
    timeFrame: { start: entry.timeFrame.start.toStringFormatted, end: entry.timeFrame.end.toStringFormatted },
    monday: entry.monday,
    tuesday: entry.tuesday,
    wednesday: entry.wednesday,
    thursday: entry.thursday,
    friday: entry.friday,
    saturday: entry.saturday,
    sunday: entry.sunday,
    id: entry.id,
  };
}

export function weeklyScheduleToMap(schedule: WeeklySchedule): StoredMap {
  return { list: schedule.list === null ? null : schedule.list.map(weekScheduleToMap) };
}

export function dependencyToMap(dependency: Dependency): StoredMap {
  return {
    thingId: dependency.thingId,
    groupId: dependency.groupId,
    completionCriteria: finishedStatusValues[dependency.completionCriteria],
    dependantThingId: dependency.dependantThingId,
  };
}

/** The stored form of [thing], with the keys in the order of the original. */
export function thingToMap(thing: ThingFields): StoredMap {
  return {
    id: thing.id,
    creationId: thing.creationId,
    groupId: thing.groupId,
    name: thing.name,
    description: thing.description,
    completionDates: thing.completionDates.map((date) => date.toStoredText()),
    deletionDate: storedDate(thing.deletionDate),
    startDate: storedDate(thing.startDate),
    finishDate: storedDate(thing.finishDate),
    weeklySchedule: thing.weeklySchedule === null ? null : weeklyScheduleToMap(thing.weeklySchedule),
    importance: thing.importance,
    needs: [...thing.needs],
    lastRejection: storedDate(thing.lastRejection),
    durationMin: thing.durationMin,
    durationMax: thing.durationMax,
    repetitions: thing.repetitions,
    repetitionsUnit: timePeriodValues[thing.repetitionsUnit],
    wait: thing.wait,
    waitUnit: timePeriodValues[thing.waitUnit],
    dependencies: thing.dependencies.map(dependencyToMap),
    lastUpdateOfDependants: storedDate(thing.lastUpdateOfDependants),
    updateDate: storedDate(thing.updateDate),
    documentType: "Thing",
  };
}

/** The stored fields of the session settings that the user mutations write. */
export function userFieldsToMap(user: ThingsUser): StoredMap {
  return {
    activeThing: user.activeThing,
    activeThingGroup: user.activeThingGroup,
    sessionStart: storedDate(user.sessionStart),
    activeThingSetDate: storedDate(user.activeThingSetDate),
    sessionDuration: user.sessionDuration,
    avoidedGroups: [...user.avoidedGroups],
    unmetGroupNeeds: Object.fromEntries([...user.unmetNeeds].map(([group, needs]) => [group, [...needs]])),
    groupAvoidanceType: groupAvoidanceTypeValues[user.groupAvoidanceType],
    minimumImportanceRequired: user.minimumImportanceRequired,
    startSessionWithShortTask: user.startSessionWithShortTask,
  };
}

type Reader = (value: unknown, name: string) => never;

const fail: Reader = (value, name) => {
  throw new Error(`Unexpected value ${JSON.stringify(value)} for ${name}.`);
};

// The original's mapper reads plain values loosely: a number as text, "4" as a number, 1 as true. Eva reads
// files that people write by hand, so the copy reads them the same way.

function text(value: unknown, name: string): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fail(value, name);
}

function optionalText(value: unknown, name: string): string | null {
  return value === null || value === undefined ? null : text(value, name);
}

// The texts of Dart's `double.parse`. `Number` also reads "0b11" and "0o7", which Dart refuses.
const dartDouble = /^[+-]?(?:NaN|Infinity|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)$/iu;
const dartHexInteger = /^([+-]?)0x([0-9a-f]+)$/iu;

function parseDouble(trimmed: string): number {
  return trimmed.replace(/^[+-]/u, "") === "NaN" ? Number.NaN : Number(trimmed);
}

/** Dart's mapper for a `double`: `double.parse(value.toString())`. */
function double(value: unknown, name: string): number {
  if (typeof value === "number") return value;
  const trimmed = typeof value === "string" ? dartTrim(value) : "";
  return dartDouble.test(trimmed) ? parseDouble(trimmed) : fail(value, name);
}

/** Dart's mapper for an `int`: `num.parse(value.toString()).round()`, which refuses NaN and the infinities. */
function integer(value: unknown, name: string): number {
  const trimmed = typeof value === "string" ? dartTrim(value) : "";
  const hex = dartHexInteger.exec(trimmed);
  const parsed =
    typeof value === "number"
      ? value
      : hex === null
        ? double(value, name)
        : (hex[1] === "-" ? -1 : 1) * Number.parseInt(hex[2] ?? "", 16);
  return Number.isFinite(parsed) ? dartRound(parsed) : fail(value, name);
}

/** Dart's mapper for a `bool`: a number is true when it is not 0, a text when it is "true". */
const boolean = (value: unknown): boolean => (typeof value === "number" ? value !== 0 : String(value) === "true");

function list(value: unknown, name: string): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : fail(value, name);
}

function object(value: unknown, name: string): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : fail(value, name);
}

/** A stored date: a text, as Dart's `DateTime.parse` reads it, or milliseconds since the epoch. In UTC. */
function date(value: unknown, name: string, parseDate: (text: string) => ZonedDate): ZonedDate | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return parseStoredDate("1970-01-01T00:00:00Z").add(dartRound(value) * 1000);
  return parseDate(text(value, name));
}

/** A stored duration: whole microseconds, cut toward zero. A missing or null value takes the default of the field. */
function storedDuration(value: unknown, name: string, fallback: Duration): Duration {
  if (value === undefined || value === null) return fallback;
  // Dart's `toInt()` has no -0, and refuses NaN and the infinities.
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) + 0 : fail(value, name);
}

export function weekScheduleFromMap(map: unknown): WeekSchedule {
  const fields = object(map, "WeekSchedule");
  const frame = object(fields["timeFrame"], "timeFrame");
  const day = (key: string): boolean =>
    fields[key] === undefined || fields[key] === null ? false : boolean(fields[key]);
  const id = optionalText(fields["id"], "id");
  return new WeekSchedule(
    new DayTimeFrame(DayTime.parse(text(frame["start"], "start")), DayTime.parse(text(frame["end"], "end"))),
    {
      monday: day("monday"),
      tuesday: day("tuesday"),
      wednesday: day("wednesday"),
      thursday: day("thursday"),
      friday: day("friday"),
      saturday: day("saturday"),
      sunday: day("sunday"),
    },
    id ?? undefined,
  );
}

export function weeklyScheduleFromMap(map: unknown): WeeklySchedule {
  const entries = object(map, "WeeklySchedule")["list"];
  return new WeeklySchedule(
    entries === null || entries === undefined ? null : list(entries, "list").map(weekScheduleFromMap),
  );
}

export function dependencyFromMap(map: unknown): Dependency {
  const fields = object(map, "Dependency");
  return new Dependency(
    text(fields["thingId"], "thingId"),
    text(fields["groupId"], "groupId"),
    enumOf<FinishedStatus>(finishedStatusValues, fields["completionCriteria"], "completionCriteria"),
    optionalText(fields["dependantThingId"], "dependantThingId"),
  );
}

/**
 * A Thing from its stored form, as the original's `ThingFSMapper.fromMap` reads it: a missing field takes its
 * default. Its dates are in UTC: move them into the person's zone with [Thing.withDates].
 */
export function thingFromMap(map: unknown, parseDate: (text: string) => ZonedDate = parseStoredDate): Thing {
  const fields = object(map, "Thing");
  const optionalDate = (key: string): ZonedDate | null => date(fields[key], key, parseDate);
  const period = (key: string, fallback: TimePeriod): TimePeriod =>
    fields[key] === undefined || fields[key] === null
      ? fallback
      : enumOf<TimePeriod>(timePeriodValues, fields[key], key);
  const integerField = (key: string, fallback: number): number =>
    fields[key] === undefined || fields[key] === null ? fallback : integer(fields[key], key);
  const completionDates = fields["completionDates"];
  const needs = fields["needs"];
  const dependencies = fields["dependencies"];
  const schedule = fields["weeklySchedule"];
  const importance = fields["importance"];
  return new Thing({
    id: optionalText(fields["id"], "id"),
    creationId: optionalText(fields["creationId"], "creationId") ?? "",
    groupId: text(fields["groupId"], "groupId"),
    name: optionalText(fields["name"], "name"),
    description: optionalText(fields["description"], "description"),
    completionDates:
      completionDates === undefined || completionDates === null
        ? []
        : list(completionDates, "completionDates").map(
            (item) => date(item, "completionDates", parseDate) ?? fail(item, "completionDates"),
          ),
    deletionDate: optionalDate("deletionDate"),
    startDate: optionalDate("startDate"),
    finishDate: optionalDate("finishDate"),
    weeklySchedule: schedule === undefined || schedule === null ? null : weeklyScheduleFromMap(schedule),
    importance: importance === undefined || importance === null ? 2 / 3 : double(importance, "importance"),
    needs: needs === undefined || needs === null ? [] : list(needs, "needs").map((item) => text(item, "needs")),
    lastRejection: optionalDate("lastRejection"),
    durationMin: storedDuration(fields["durationMin"], "durationMin", 0),
    durationMax: storedDuration(fields["durationMax"], "durationMax", 300_000_000),
    repetitions: integerField("repetitions", 1),
    repetitionsUnit: period("repetitionsUnit", "total"),
    wait: integerField("wait", 0),
    waitUnit: period("waitUnit", "day"),
    dependencies:
      dependencies === undefined || dependencies === null
        ? []
        : list(dependencies, "dependencies").map(dependencyFromMap),
    lastUpdateOfDependants: optionalDate("lastUpdateOfDependants"),
    updateDate: optionalDate("updateDate"),
  });
}

/**
 * A stored Thing document read as the app reads it, with its [id] and [groupId], which Firestore kept in the
 * path. Two legacy fields are still read: `priority` wins over `importance`, and a single `completionDate` joins
 * `completionDates` when it is not there yet.
 */
export function thingFromStored(
  stored: Readonly<Record<string, unknown>>,
  id: string,
  groupId: string,
  parseDate: (text: string) => ZonedDate = parseStoredDate,
): Thing {
  // The mapper reads every date field with `DateTime.parse`. Only the legacy field takes [parseDate].
  let thing = thingFromMap({ ...stored, id, groupId });
  const priority = stored["priority"];
  if (priority !== null && priority !== undefined)
    thing = thing.copyWith({ importance: typeof priority === "number" ? priority : fail(priority, "priority") });
  const completionDate = stored["completionDate"];
  if (completionDate !== null && completionDate !== undefined) {
    const oldDate = parseDate(
      typeof completionDate === "string" ? completionDate : fail(completionDate, "completionDate"),
    );
    if (!thing.completionDates.some((existing) => existing.equals(oldDate))) {
      thing = thing.copyWith({ completionDates: [...thing.completionDates, oldDate] });
    }
  }
  return thing;
}

/** The session fields of a person from their stored form. Missing fields take their defaults. */
export function thingsUserFromMap(map: unknown, parseDate: (text: string) => ZonedDate = parseStoredDate): ThingsUser {
  const fields = object(map, "User");
  const present = (key: string): boolean => fields[key] !== undefined && fields[key] !== null;
  const unmet = present("unmetGroupNeeds") ? object(fields["unmetGroupNeeds"], "unmetGroupNeeds") : {};
  return new ThingsUser({
    id: optionalText(fields["id"], "id"),
    activeThing: optionalText(fields["activeThing"], "activeThing"),
    activeThingGroup: optionalText(fields["activeThingGroup"], "activeThingGroup"),
    sessionStart: date(fields["sessionStart"], "sessionStart", parseDate),
    activeThingSetDate: date(fields["activeThingSetDate"], "activeThingSetDate", parseDate),
    sessionDuration: present("sessionDuration")
      ? storedDuration(fields["sessionDuration"], "sessionDuration", 0)
      : null,
    avoidedGroups: present("avoidedGroups")
      ? list(fields["avoidedGroups"], "avoidedGroups").map((item) => text(item, "avoidedGroups"))
      : [],
    ...(present("daysUntilAutomaticDeletionOfFinalizedThings")
      ? {
          daysUntilAutomaticDeletionOfFinalizedThings: integer(
            fields["daysUntilAutomaticDeletionOfFinalizedThings"],
            "days",
          ),
        }
      : {}),
    ...(present("daysUntilPermanentDeletionOfDeletedThings")
      ? {
          daysUntilPermanentDeletionOfDeletedThings: integer(
            fields["daysUntilPermanentDeletionOfDeletedThings"],
            "days",
          ),
        }
      : {}),
    unmetNeeds: new Map(
      Object.entries(unmet).map(([group, needs]) => [
        group,
        [...new Set(list(needs, group).map((item) => text(item, group)))],
      ]),
    ),
    groupAvoidanceType: present("groupAvoidanceType")
      ? enumOf<GroupAvoidanceType>(groupAvoidanceTypeValues, fields["groupAvoidanceType"], "groupAvoidanceType")
      : "deprioritize",
    minimumImportanceRequired: present("minimumImportanceRequired")
      ? double(fields["minimumImportanceRequired"], "minimumImportanceRequired")
      : 0,
    startSessionWithShortTask: present("startSessionWithShortTask")
      ? boolean(fields["startSessionWithShortTask"])
      : true,
  });
}
