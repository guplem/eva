/**
 * The copy of the outside Things app into Thing files (#1416). The `things-migration` skill runs the outside
 * program and saves its JSON. This module reads that JSON only, so it needs no process and a test uses fake files.
 *
 * Each file keeps the id of its source Thing. So dependencies and the active Thing need no mapping, the check
 * compares ids, and a second run finds each Thing and creates none.
 */
import { EvaError, isEvaError } from "../../shared/errors.ts";
import { timePeriodValues, type FinishedStatus, type GroupAvoidanceType, type TimePeriod } from "./engine/models.ts";
import { DayTime, DayTimeFrame, WeekSchedule, WeeklySchedule } from "./engine/schedule.ts";
import { Dependency } from "./engine/thing.ts";
import { microsecondsPerMinute, type Duration, type ZonedDate } from "./engine/zoned-date.ts";
import { parseFileDate, parseImportance } from "./thing-values.ts";
import type { ThingsService } from "./things-service.ts";
import type { PickPreview, SessionImport } from "./things-session.ts";
import type { ThingChanges } from "./thing-writer.ts";

export interface OutsideImportInput {
  /** The JSON of `things list --state all --json`. */
  readonly list: unknown;
  /** The JSON of `things settings --json`. Without it, the session stays as it is. */
  readonly settings?: unknown;
  /** The JSON of `things active --json`. */
  readonly active?: unknown;
  /** The folder of each group, by the group's id or name. Any other group goes to the owner's own folder. */
  readonly folders: Readonly<Record<string, string>>;
  /** Writes nothing, and says what a run would do. */
  readonly dryRun?: boolean;
}

export interface ImportGroup {
  readonly id: string;
  readonly name: string | null;
  readonly folder: string;
  /** How many Things a run creates in it. */
  readonly create: number;
  /** How many it skips: deleted, or in the vault already. */
  readonly skip: number;
}

export interface OutsideImportResult {
  readonly groups: readonly ImportGroup[];
  /** The Things that the run created, or would create in a dry run. A dry run gives no path. */
  readonly created: readonly { readonly id: string; readonly name: string; readonly path: string | null }[];
  readonly skipped: readonly { readonly id: string; readonly name: string; readonly reason: "deleted" | "exists" }[];
  /** The Things that Eva could not write. A next run tries them again. */
  readonly failed: readonly { readonly id: string; readonly name: string; readonly message: string }[];
  /** True when the run copied the session. A dry run copies none. */
  readonly session: boolean;
  /** What can make the pick of Eva differ from the outside app, such as an avoided group in a shared folder. */
  readonly warnings: readonly string[];
}

/** One side of the check: the picked Thing, or why none. */
export interface PickSide {
  readonly id: string | null;
  readonly name: string | null;
  readonly reason: string | null;
}

export interface NextCheck {
  readonly same: boolean;
  readonly availableMinutes: number;
  readonly outside: PickSide;
  readonly eva: PickSide;
}

interface OutsideThing {
  readonly id: string;
  readonly groupId: string;
  readonly groupName: string | null;
  readonly name: string;
  readonly deleted: boolean;
  readonly fields: ThingChanges;
}

/** Copies the Things of [input] into files, then the session. Throws `thing_invalid` before any write for bad JSON. */
export function importOutsideThings(things: ThingsService, input: OutsideImportInput): OutsideImportResult {
  const zone = things.overview().zone;
  const outside = readList(input.list, zone);
  const folderOf = groupFolders(outside, input.folders, things.ownFolder);
  // Read before any write, so a bad file changes nothing.
  const session = input.settings === undefined ? null : readSettings(input.settings, input.active, zone, folderOf);
  // A folder that the scan skips, such as `.eva` or a clone, fails here: a dry run must not promise it.
  for (const thing of outside) things.folderPath(folderOf(thing.groupId, thing.groupName));
  for (const folder of session?.avoidedFolders ?? []) things.folderPath(folder);
  const known = new Set(
    things.list({ includeDeleted: true, includeFinished: true }).things.map(({ thing }) => thing.id),
  );
  const created: { id: string; name: string; path: string | null }[] = [];
  const skipped: { id: string; name: string; reason: "deleted" | "exists" }[] = [];
  const failed: { id: string; name: string; message: string }[] = [];
  for (const thing of outside) {
    if (thing.deleted) skipped.push({ id: thing.id, name: thing.name, reason: "deleted" });
    else if (known.has(thing.id)) skipped.push({ id: thing.id, name: thing.name, reason: "exists" });
    else if (input.dryRun === true) created.push({ id: thing.id, name: thing.name, path: null });
    else {
      try {
        const entry = things.create({
          id: thing.id,
          name: thing.name,
          folder: folderOf(thing.groupId, thing.groupName),
          fields: thing.fields,
        });
        created.push({ id: thing.id, name: thing.name, path: entry.path });
      } catch (error) {
        if (!isEvaError(error)) throw error;
        failed.push({ id: thing.id, name: thing.name, message: error.message });
      }
    }
  }
  if (session !== null && input.dryRun !== true) things.importSession(session);
  return {
    groups: groupsOf(outside, folderOf, created, failed),
    created,
    skipped,
    failed,
    session: session !== null && input.dryRun !== true,
    warnings: input.settings === undefined ? [] : avoidanceWarnings(outside, input.settings, folderOf),
  };
}

/**
 * Compares the outside program's `things next --json` with the pick of Eva's engine, for the same time. Eva's pick
 * writes nothing. [firstOfSession] is true when the outside call had `--session-start`.
 */
export function checkOutsideNext(things: ThingsService, next: unknown, firstOfSession = false): NextCheck {
  const fields = object(next, "the JSON of `things next --json`");
  const minutes = fields["availableMinutes"];
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes < 0)
    throw invalid("`availableMinutes` must be a number of minutes");
  const thing = fields["thing"] === null || fields["thing"] === undefined ? null : object(fields["thing"], "thing");
  const outside: PickSide = {
    id: thing === null ? null : text(thing["id"], "thing.id"),
    name: thing === null ? null : optionalText(thing["name"], "thing.name"),
    reason: optionalText(fields["reason"], "reason"),
  };
  const preview: PickPreview = things.previewPick({
    availableTime: Math.round(minutes * microsecondsPerMinute),
    firstOfSession,
  });
  const eva: PickSide = {
    id: preview.thing?.thing.id ?? null,
    name: preview.thing?.thing.name ?? null,
    reason: preview.reason === "picked" ? null : preview.reason,
  };
  const sameReason = outside.id !== null || evaReasons[outside.reason ?? ""] === eva.reason;
  return { same: outside.id === eva.id && sameReason, availableMinutes: minutes, outside, eva };
}

/** The reason of the outside program for no pick, as Eva names it. */
const evaReasons: Readonly<Record<string, string>> = {
  noAvailableTime: "noSessionTime",
  nothingAvailable: "nothingToDo",
};

// Reading the outside JSON.

function invalid(reason: string): EvaError {
  return new EvaError("thing_invalid", `The file is not the JSON of the outside things program: ${reason}.`);
}

function object(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(`${what} must be an object`);
  return value as Record<string, unknown>;
}

function list(value: unknown, what: string): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalid(`${what} must be a list`);
  return value as unknown[];
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string" || value.trim() === "") throw invalid(`${what} must be a text`);
  return value;
}

/** A text, or null. The outside app stores "" for a field that the person emptied: that is no text either. */
function optionalText(value: unknown, what: string): string | null {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) return null;
  return text(value, what);
}

function number(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw invalid(`${what} must be a number`);
  return value;
}

function date(value: unknown, what: string, zone: string): ZonedDate | null {
  if (value === undefined || value === null) return null;
  try {
    return parseFileDate(text(value, what), zone);
  } catch (error) {
    if (isEvaError(error)) throw error;
    throw invalid(`${what} must be a date`);
  }
}

const minutes = (value: unknown, what: string): Duration => Math.round(number(value, what) * microsecondsPerMinute);

function period(value: unknown, what: string): TimePeriod {
  const name = value === "any-time" ? "anyTime" : value;
  if (typeof name !== "string" || !Object.hasOwn(timePeriodValues, name)) throw invalid(`${what} must be a unit`);
  return name as TimePeriod;
}

const dayKeys: Readonly<Record<string, string>> = {
  mon: "monday",
  tue: "tuesday",
  wed: "wednesday",
  thu: "thursday",
  fri: "friday",
  sat: "saturday",
  sun: "sunday",
};

function schedule(value: unknown): WeeklySchedule | null {
  const windows = list(value, "weeklySchedule");
  if (windows.length === 0) return null;
  return new WeeklySchedule(
    windows.map((item) => {
      const window = object(item, "a window of weeklySchedule");
      const days = Object.fromEntries(
        list(window["days"], "days").map((day) => {
          const key = dayKeys[String(day)];
          if (key === undefined) throw invalid(`"${String(day)}" is not a day`);
          return [key, true];
        }),
      );
      const frame = new DayTimeFrame(
        DayTime.parse(text(window["start"], "start")),
        DayTime.parse(text(window["end"], "end")),
      );
      const id = optionalText(window["id"], "id");
      return new WeekSchedule(frame, days, id ?? undefined);
    }),
  );
}

/** The name of a Thing: its own, else the first line of its description. A file needs a name. */
function nameOf(name: string | null, description: string | null): string {
  if (name !== null && name.trim() !== "") return name.trim();
  const line = (description ?? "").split("\n").find((part) => part.trim() !== "");
  return line === undefined ? "Thing" : Array.from(line.trim()).slice(0, 80).join("");
}

function readThing(value: unknown, zone: string): OutsideThing {
  const fields = object(value, "a Thing");
  // A stored id has no spaces around it: the second run must find it.
  const id = text(fields["id"], "id").trim();
  const description = optionalText(fields["description"], "description");
  const frequency = object(fields["frequency"] ?? {}, "frequency");
  const needs = list(fields["needs"], "needs")
    .map((need) => optionalText(object(need, "a Need")["name"], "the name of a Need"))
    .filter((name): name is string => name !== null);
  const dependencies = list(fields["dependencies"], "dependencies").map((item) => {
    const dependency = object(item, "a dependency");
    const criteria = dependency["completionCriteria"] === "fullyFinished" ? "fullyFinished" : "temporallyFinished";
    // Eva finds the group of a dependency from its file.
    return new Dependency(text(dependency["thingId"], "thingId").trim(), "", criteria satisfies FinishedStatus, id);
  });
  const changes: Record<string, unknown> = {
    description,
    importance: number(fields["importance"], "importance"),
    durationMin: minutes(fields["durationMinimumMinutes"], "durationMinimumMinutes"),
    durationMax: minutes(fields["durationMaximumMinutes"], "durationMaximumMinutes"),
    startDate: date(fields["startDate"], "startDate", zone),
    finishDate: date(fields["finishDate"], "finishDate", zone),
    lastRejection: date(fields["lastRejection"], "lastRejection", zone),
    completionDates: list(fields["completionDates"], "completionDates").map((item) => {
      const done = date(item, "completionDates", zone);
      if (done === null) throw invalid("a completion date is empty");
      return done;
    }),
    weeklySchedule: schedule(fields["weeklySchedule"]),
    needs,
    dependencies,
    repetitions: number(frequency["repetitions"] ?? 1, "repetitions"),
    repetitionsUnit: period(frequency["repetitionsUnit"] ?? "total", "repetitionsUnit"),
    wait: number(frequency["wait"] ?? 0, "wait"),
    waitUnit: period(frequency["waitUnit"] ?? "day", "waitUnit"),
  };
  return {
    id,
    groupId: text(fields["groupId"], "groupId"),
    groupName: optionalText(fields["groupName"], "groupName"),
    name: nameOf(optionalText(fields["name"], "name"), description),
    deleted: fields["deleted"] === true,
    fields: changes,
  };
}

function readList(value: unknown, zone: string): OutsideThing[] {
  const things = object(value, "the list")["things"];
  if (!Array.isArray(things)) throw invalid("it has no list `things`");
  return (things as unknown[]).map((thing) => readThing(thing, zone));
}

/** The folder of each group. A key of [folders] that names no group of the list is an error: a typing error. */
function groupFolders(
  things: readonly OutsideThing[],
  folders: Readonly<Record<string, string>>,
  fallback: string,
): (groupId: string, groupName: string | null) => string {
  const groups = new Map(things.map((thing) => [thing.groupId, thing.groupName]));
  for (const key of Object.keys(folders))
    if (!groups.has(key) && ![...groups.values()].includes(key))
      throw new EvaError("thing_invalid", `No group of the list has the id or the name "${key}".`);
  return (groupId, groupName) => folders[groupId] ?? (groupName === null ? undefined : folders[groupName]) ?? fallback;
}

function groupsOf(
  things: readonly OutsideThing[],
  folderOf: (groupId: string, groupName: string | null) => string,
  created: readonly { readonly id: string }[],
  failed: readonly { readonly id: string }[],
): ImportGroup[] {
  const made = new Set(created.map(({ id }) => id));
  const notDone = new Set(failed.map(({ id }) => id));
  const groups = new Map<string, ImportGroup>();
  for (const thing of things) {
    const group = groups.get(thing.groupId) ?? {
      id: thing.groupId,
      name: thing.groupName,
      folder: folderOf(thing.groupId, thing.groupName),
      create: 0,
      skip: 0,
    };
    if (made.has(thing.id)) groups.set(thing.groupId, { ...group, create: group.create + 1 });
    else if (notDone.has(thing.id)) groups.set(thing.groupId, group);
    else groups.set(thing.groupId, { ...group, skip: group.skip + 1 });
  }
  return [...groups.values()];
}

const avoidanceTypes: Readonly<Record<string, GroupAvoidanceType>> = {
  deprioritize: "deprioritize",
  avoid: "avoid",
  "completely-avoid": "completelyAvoid",
};

function readSettings(
  value: unknown,
  activeValue: unknown,
  zone: string,
  folderOf: (groupId: string, groupName: string | null) => string,
): SessionImport {
  const settings = object(object(value, "the settings")["settings"], "settings");
  const session = object(settings["session"] ?? {}, "session");
  const length = session["durationMinutes"];
  const word = settings["groupAvoidance"] ?? "deprioritize";
  const avoidance = typeof word === "string" ? avoidanceTypes[word] : undefined;
  if (avoidance === undefined) throw invalid("`groupAvoidance` is not known");
  let minimum: number;
  try {
    minimum = parseImportance(settings["minimumImportance"] ?? "negligible");
  } catch {
    throw invalid("`minimumImportance` is not a level");
  }
  const active = activeValue === undefined ? null : object(activeValue, "the active Thing");
  const activeThing = active === null || active["thing"] === null ? null : object(active["thing"], "thing");
  return {
    sessionStart: date(session["start"], "session.start", zone),
    sessionDuration: length === null || length === undefined ? null : minutes(length, "durationMinutes"),
    activeThing: activeThing === null ? null : text(activeThing["id"], "thing.id").trim(),
    activeSince: active === null ? null : date(active["activeSince"], "activeSince", zone),
    unmetNeeds: list(settings["unmetNeeds"], "unmetNeeds").flatMap((group) =>
      list(object(group, "a group of unmetNeeds")["needs"], "needs")
        .map((need) => optionalText(object(need, "a Need")["name"], "the name of a Need"))
        .filter((name): name is string => name !== null),
    ),
    avoidedFolders: [
      ...new Set(
        list(settings["avoidedGroups"], "avoidedGroups").map((item) => {
          const group = object(item, "an avoided group");
          return folderOf(text(group["id"], "id"), optionalText(group["name"], "name"));
        }),
      ),
    ],
    groupAvoidanceType: avoidance,
    minimumImportanceRequired: minimum,
    startSessionWithShortTask: settings["startSessionWithShortTask"] !== false,
  };
}

/**
 * A warning for each avoided group whose folder holds another group too. A folder takes the place of a group, so
 * Eva then avoids the other group as well, and her pick can differ from the outside app.
 */
function avoidanceWarnings(
  things: readonly OutsideThing[],
  value: unknown,
  folderOf: (groupId: string, groupName: string | null) => string,
): string[] {
  const settings = object(object(value, "the settings")["settings"], "settings");
  const avoided = list(settings["avoidedGroups"], "avoidedGroups").map((item) => {
    const group = object(item, "an avoided group");
    return { id: text(group["id"], "id"), name: optionalText(group["name"], "name") };
  });
  const avoidedIds = new Set(avoided.map(({ id }) => id));
  const others = new Map(
    things.filter((thing) => !avoidedIds.has(thing.groupId)).map((thing) => [thing.groupId, thing.groupName]),
  );
  return avoided.flatMap((group) => {
    const folder = folderOf(group.id, group.name);
    const sharing = [...others].filter(([id, name]) => folderOf(id, name) === folder).map(([id, name]) => name ?? id);
    if (sharing.length === 0) return [];
    const names = sharing.map((name) => `"${name}"`).join(", ");
    return [
      `The avoided group "${group.name ?? group.id}" shares the folder "${folder}" with ${names}. Give it a folder of its own.`,
    ];
  });
}
