/**
 * The schedules of `.eva/schedules.json` become Things of Eva in `.eva/Things/` (#1417). The runner of Eva's work
 * runs them on the engine of the Things, and the Scheduler is gone. The decisions are in
 * `docs/plans/schedules-become-eva-work.md`.
 *
 * - `at` and `days`, and an interval of whole days or weeks: one run in each period. A window from `at` − 1 minute to
 *   `at` + 60 minutes (the old grace time) holds the time of day. A wait of N × 24 − 2 hours blocks a second run.
 * - An interval of hours: a wait of N × 60 − 5 minutes, and no window.
 * - A one-off: one run in total, from its time.
 * - `until`: the finish is the start of the next day, or the end of a window that crosses midnight. A `[[done]]`
 *   end: the finish is its slot.
 * - The machine state of the Scheduler: the slot of the last run becomes a completion, so a run never comes twice.
 *   A run at or after the latest slot of the rule counts as that slot, so an edited time still runs today. With no
 *   state, the latest slot before now counts as run, as the Scheduler skipped a due slot after a lost state.
 * - A schedules file of another version, or with no list, waits: the Scheduler ran nothing from it.
 * - A model other than `haiku`, `sonnet` or `opus` goes: the Scheduler used the default model for it.
 *
 * Each Thing keeps the schedule id as its id, so a Telegram topic and an alert still find it. The migration writes
 * the Things first, then deletes the state file, and the schedules file last. Git keeps the schedules file.
 *
 * The migration is frozen: it holds its own copy of the parsing, the timing and the file names.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { readJsonTolerant, writeFileAtomic } from "../../shared/files.ts";
import { migrationBackupPath, type Migration, type MigrationContext } from "./migration-runner.ts";

type JsonObject = Record<string, unknown>;

/** One valid entry of the schedules file. */
interface OldSchedule {
  readonly id: string;
  readonly name: string;
  readonly at: string | null;
  /** Day numbers from 0 (Sunday) to 6. */
  readonly days: readonly number[] | null;
  readonly every: { readonly count: number; readonly unit: "h" | "d" | "w" } | null;
  readonly from: string | null;
  readonly until: string | null;
  readonly text: string | null;
  readonly file: string | null;
  readonly prompt: string | null;
  readonly model: string | null;
  readonly enabled: boolean;
}

/** What the Scheduler knew of one schedule. Every slot is a wall-clock time `YYYY-MM-DDTHH:MM`. */
interface OldState {
  readonly firstSeen: string | null;
  readonly lastFired: string | null;
  readonly done: string | null;
  readonly onceSeen: { readonly from: string; readonly at: string } | null;
}

const idPattern = /^[a-z0-9-]{1,32}$/;
const timePattern = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;
const everyPattern = /^([1-9][0-9]{0,2})([hdw])$/;
const slotPattern = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]$/;
const dayNames = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const knownModels = ["haiku", "sonnet", "opus"];
/** The names of the days of the Things, from Sunday, as the Scheduler counted them. */
const thingDayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const dayMinutes = 24 * 60;
const minuteMs = 60_000;
/** The Scheduler still ran a slot up to this late. */
const graceMinutes = 60;
const thingsFolder = join(".eva", "Things");
const thingSuffix = ".thing.md";
/** A file name keeps at most this many characters of the name, so the path fits on Windows. */
const maxFileNameLength = 120;
const forbiddenInFileName = /[\\/:*?"<>|\p{Cc}]/gu;
/** Windows opens a device for these names, whatever the extension. */
const deviceName = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/iu;

/** The migration with its clock. Tests give a fixed clock. */
export function makeSchedulesToEvaWork(now: () => Date): Migration {
  const migration: Migration = {
    id: "2026-12-19-schedules-to-eva-work",
    store: "vault",
    run: (context) => {
      const vaultPath = context.vaultPath;
      if (vaultPath === null || !existsSync(vaultPath)) return "later";
      const schedulesPath = join(vaultPath, ".eva", "schedules.json");
      const statePath = join(context.paths.stateFolder, "schedules-state.json");
      if (!existsSync(schedulesPath)) {
        rmSync(statePath, { force: true });
        return "done";
      }
      const read = readJsonTolerant(schedulesPath);
      // A file that the person or an agent broke waits for its repair: a guess would lose schedules.
      if (!read.ok) return "later";
      // The Scheduler ran nothing from a file of another version or with no list. It waits the same way.
      const file = read.value as { version?: unknown; schedules?: unknown } | null;
      if (file?.version !== 1 || !Array.isArray(file.schedules)) return "later";
      const schedules = validSchedules(file.schedules);
      // A run that stopped halfway deleted the state file, but kept its copy.
      const stateBackup = migrationBackupPath(context.paths, migration, join("machine", "schedules-state.json"));
      const states = readStates(statePath) ?? readStates(stateBackup);
      const zone = timeZoneOf(vaultPath);
      const known = thingIds(vaultPath);
      const nowSlot = wallClockOf(now(), zone);
      for (const schedule of schedules) {
        if (known.has(schedule.id)) continue;
        const state = states === null ? null : (states.get(schedule.id) ?? null);
        const path = freePath(vaultPath, schedule.name);
        context.write(path, thingText(schedule, state, zone, nowSlot, basename(path, thingSuffix)));
        known.add(schedule.id);
      }
      // The schedules file goes last. While it stays, the migration runs again, and the migration runner removes the
      // Things that a failed run wrote.
      removeWithBackup(context, migration, statePath, join("machine", "schedules-state.json"));
      removeWithBackup(context, migration, schedulesPath, join(".eva", "schedules.json"));
      return "done";
    },
  };
  return migration;
}

export const schedulesToEvaWork = makeSchedulesToEvaWork(() => new Date());

/** The runner keeps a copy only of a file that it writes, so a delete keeps its own. */
function removeWithBackup(context: MigrationContext, migration: Migration, path: string, name: string): void {
  if (!existsSync(path)) return;
  const backup = migrationBackupPath(context.paths, migration, name);
  if (!existsSync(backup)) writeFileAtomic(backup, readFileSync(path, "utf-8"));
  rmSync(path, { force: true });
}

// The Thing file.

/** The text of the Thing file. [fileName] is its name without the suffix: the header names the Thing when it differs. */
function thingText(
  schedule: OldSchedule,
  state: OldState | null,
  zone: string,
  nowSlot: string,
  fileName: string,
): string {
  const header: JsonObject = { id: schedule.id };
  if (fileName !== schedule.name) header["name"] = schedule.name;
  const once = schedule.every === null && schedule.from !== null;
  if (once) {
    header["repetitions"] = 1;
    header["repetitionsUnit"] = "total";
  } else {
    header["repetitions"] = 1;
    header["repetitionsUnit"] = "anyTime";
    const timing = timingOf(schedule);
    header["wait"] = timing.wait;
    header["waitUnit"] = timing.waitUnit;
  }
  if (schedule.from !== null) header["startDate"] = dateText(schedule.from, zone);
  const lastRun = lastRunOf(schedule, state, nowSlot);
  if (state?.done !== null && state?.done !== undefined) header["finishDate"] = dateText(state.done, zone);
  else if (schedule.until !== null && !once)
    header["finishDate"] = dateText(`${nextDay(schedule.until)}T${clockText(afterMidnightMinutes(schedule))}`, zone);
  if (!once) {
    const windows = windowsOf(schedule);
    if (windows.length > 0) header["weeklySchedule"] = windows;
  }
  if (lastRun !== null) header["completionDates"] = [dateText(lastRun, zone)];
  // The Scheduler gave any other model the default model, and the core now refuses it.
  if (schedule.model !== null && knownModels.includes(schedule.model)) header["model"] = schedule.model;
  if (schedule.text !== null) header["text"] = schedule.text;
  if (schedule.file !== null) header["file"] = schedule.file;
  if (!schedule.enabled) header["enabled"] = false;
  const body = schedule.prompt === null ? "" : `\n${schedule.prompt}\n`;
  return `---\n${stringifyYaml(header, { lineWidth: 0 })}---\n${body}`;
}

/** The wait of a schedule that repeats. */
function timingOf(schedule: OldSchedule): { wait: number; waitUnit: "hour" | "minute" } {
  const days = periodDays(schedule);
  if (days !== null) return { wait: days * 24 - 2, waitUnit: "hour" };
  return { wait: (schedule.every?.count ?? 1) * 60 - 5, waitUnit: "minute" };
}

/** The days of one period of a schedule that runs at a time of day, or null for an interval of hours. */
function periodDays(schedule: OldSchedule): number | null {
  const every = schedule.every;
  if (every === null) return 1;
  if (every.unit === "d") return every.count;
  if (every.unit === "w") return every.count * 7;
  return every.count % 24 === 0 ? every.count / 24 : null;
}

/** The minute of the day of the window, for a schedule that runs at a time of day. */
function windowMinute(schedule: OldSchedule): number {
  const time = schedule.every === null ? (schedule.at ?? "00:00") : (schedule.from ?? "").slice(11, 16);
  const [hours, minutes] = time.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

/**
 * The minutes of the part of the window after midnight, or 0. The finish of `until` waits for this part, so the
 * slot of the last day still runs after midnight.
 */
function afterMidnightMinutes(schedule: OldSchedule): number {
  if (periodDays(schedule) === null) return 0;
  const part = windowMinute(schedule) + graceMinutes - dayMinutes;
  // As in the windows: a part of one minute holds no moment.
  return part > 1 ? part : 0;
}

/** The time of day and the days of the window, or none for an interval of hours. */
function windowsOf(schedule: OldSchedule): JsonObject[] {
  if (periodDays(schedule) === null) return [];
  const every = schedule.every;
  // Days and intervals of days run each day; an interval of weeks runs on the day of its first run.
  const days =
    every === null
      ? (schedule.days ?? [0, 1, 2, 3, 4, 5, 6])
      : every.unit === "w"
        ? [weekdayOf((schedule.from ?? "").slice(0, 10))]
        : [0, 1, 2, 3, 4, 5, 6];
  const at = windowMinute(schedule);
  // The engine counts a moment only strictly between the start and the end, so the window opens a minute early.
  const start = at - 1;
  const end = at + graceMinutes;
  // Each window of one day, by its times, with its days. A window that crosses midnight splits in two.
  const frames = new Map<string, { start: string; end: string; days: Set<number> }>();
  for (const day of days) {
    for (let offset = -1; offset <= 1; offset++) {
      const from = Math.max(start, offset * dayMinutes);
      const to = Math.min(end, offset * dayMinutes + dayMinutes - 1);
      if (to <= from + 1) continue;
      const frame = { start: clockText(from - offset * dayMinutes), end: clockText(to - offset * dayMinutes) };
      const key = `${frame.start}-${frame.end}`;
      const entry = frames.get(key) ?? { ...frame, days: new Set<number>() };
      entry.days.add((((day + offset) % 7) + 7) % 7);
      frames.set(key, entry);
    }
  }
  return [...frames.values()].map((frame) => {
    const window: JsonObject = { timeFrame: { start: frame.start, end: frame.end } };
    for (const day of [...frame.days].sort()) window[thingDayNames[day] ?? "sunday"] = true;
    return window;
  });
}

function clockText(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * The slot of the last run, or null. A one-off ran when its slot fired, or when Eva saw it first after its time. A
 * schedule that the Scheduler never saw counts its latest slot before now as run.
 */
function lastRunOf(schedule: OldSchedule, state: OldState | null, nowSlot: string): string | null {
  const once = schedule.every === null && schedule.from !== null;
  if (state === null) return latestSlot(schedule, nowSlot);
  if (once) {
    const from = schedule.from;
    const seenLate = state.onceSeen !== null && state.onceSeen.from === from && state.onceSeen.at > from;
    return state.lastFired === from || state.done !== null || seenLate ? from : null;
  }
  if (state.lastFired !== null) {
    // The person can have changed the rule after its last run. A run at or after the latest slot of the new rule
    // counts as that slot: else a run at the old time today would block the new time today.
    const latest = latestSlot(schedule, nowSlot);
    return latest !== null && state.lastFired >= latest ? latest : state.lastFired;
  }
  // The Scheduler counted a new schedule from when it first saw it: an earlier slot never ran.
  return state.firstSeen === null ? null : latestSlot(schedule, state.firstSeen);
}

/** The last slot of the schedule at or before [slot], or null. */
function latestSlot(schedule: OldSchedule, slot: string): string | null {
  const now = minutesOf(slot);
  if (schedule.every === null && schedule.from !== null) return schedule.from <= slot ? schedule.from : null;
  if (schedule.every !== null && schedule.from !== null) {
    const from = minutesOf(schedule.from);
    if (now < from) return null;
    const unit = { h: 60, d: dayMinutes, w: 7 * dayMinutes }[schedule.every.unit];
    const step = schedule.every.count * unit;
    return slotText(from + Math.floor((now - from) / step) * step);
  }
  const [hours, minutes] = (schedule.at ?? "00:00").split(":").map(Number);
  const today = Math.floor(now / dayMinutes) * dayMinutes;
  for (let offset = 0; offset < 8; offset++) {
    const day = today - offset * dayMinutes;
    const run = day + (hours ?? 0) * 60 + (minutes ?? 0);
    if (run <= now && (schedule.days ?? []).includes(new Date(day * minuteMs).getUTCDay())) return slotText(run);
  }
  return null;
}

// Wall-clock times.

/** Minutes since 1970 of a wall-clock slot, read as if it were UTC. Only differences matter. */
function minutesOf(slot: string): number {
  return Date.parse(`${slot}:00Z`) / minuteMs;
}

function slotText(minutes: number): string {
  return new Date(minutes * minuteMs).toISOString().slice(0, 16);
}

function weekdayOf(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + dayMinutes * minuteMs).toISOString().slice(0, 10);
}

/** The wall-clock slot of a moment in the zone. */
function wallClockOf(moment: Date, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(moment);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((item) => item.type === type)?.value ?? "00";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

/** The offset of the zone at a moment, in minutes. */
function offsetMinutes(moment: number, zone: string): number {
  return Math.round((minutesOf(wallClockOf(new Date(moment), zone)) * minuteMs - moment) / minuteMs);
}

/**
 * A wall-clock slot as a date with the offset of the zone, as the Thing files hold it. A time that the clocks skip
 * moves forward, as the engine reads it.
 */
function dateText(slot: string, zone: string): string {
  const wall = minutesOf(slot) * minuteMs;
  let offset = offsetMinutes(wall, zone);
  offset = offsetMinutes(wall - offset * minuteMs, zone);
  const moment = wall - offset * minuteMs;
  const local = wallClockOf(new Date(moment), zone);
  const sign = offset < 0 ? "-" : "+";
  const size = Math.abs(offset);
  return `${local}:00${sign}${String(Math.floor(size / 60)).padStart(2, "0")}:${String(size % 60).padStart(2, "0")}`;
}

/**
 * The person's zone, from the vault settings, else the computer's zone. The runner reads the windows in this zone,
 * and Eva wrote each `at` time in it.
 */
function timeZoneOf(vaultPath: string): string {
  const read = readJsonTolerant(join(vaultPath, ".eva", "settings", "settings.json"));
  const zone = read.ok ? (read.value as { timeZone?: unknown } | null)?.timeZone : undefined;
  if (typeof zone === "string" && zone !== "") {
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: zone });
      return zone;
    } catch {
      // A bad zone from another computer falls back below.
    }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

// The files of the Things.

/** The ids of the Things of Eva, so a second run writes none twice. */
function thingIds(vaultPath: string): Set<string> {
  const ids = new Set<string>();
  for (const name of thingFileNames(vaultPath)) {
    const text = readFileSync(join(vaultPath, thingsFolder, name), "utf-8");
    const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/u.exec(text)?.[1];
    try {
      const id = (parseYaml(header ?? "") as { id?: unknown } | null)?.id;
      if (typeof id === "string") ids.add(id);
    } catch {
      // A broken file holds no id that the migration can know.
    }
  }
  return ids;
}

function thingFileNames(vaultPath: string): string[] {
  const folder = join(vaultPath, thingsFolder);
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => name.toLowerCase().endsWith(thingSuffix));
}

/** [name] as a file name, as Eva names a Thing: no character that a file system refuses, and no device name. */
function fileNameOf(name: string): string {
  const safe = Array.from(name.replace(forbiddenInFileName, "-").trim())
    .slice(0, maxFileNameLength)
    .join("")
    .replace(/[. ]+$/u, "");
  if (safe === "") return "Thing";
  return deviceName.test(safe) ? `_${safe}` : safe;
}

/** A free path for the Thing in `.eva/Things/`, with ` (2)` and so on after a name that is taken. */
function freePath(vaultPath: string, name: string): string {
  const taken = new Set(thingFileNames(vaultPath).map((file) => file.toLowerCase()));
  const base = fileNameOf(name);
  for (let count = 1; ; count++) {
    const fileName = `${count === 1 ? base : `${base} (${String(count)})`}${thingSuffix}`;
    if (!taken.has(fileName.toLowerCase())) return join(vaultPath, thingsFolder, fileName);
  }
}

// The old files.

/** The state of each schedule, or null when the file is missing or unreadable: the Scheduler then started empty. */
function readStates(path: string): Map<string, OldState> | null {
  const read = readJsonTolerant(path);
  if (!read.ok) return null;
  const schedules = (read.value as { schedules?: unknown } | null)?.schedules;
  if (!isObject(schedules)) return null;
  const states = new Map<string, OldState>();
  for (const [id, value] of Object.entries(schedules)) {
    if (!isObject(value)) continue;
    const onceSeen = value["onceSeen"];
    states.set(id, {
      firstSeen: slotOrNull(value["firstSeen"]),
      lastFired: slotOrNull(value["lastFired"]),
      done: slotOrNull(value["done"]),
      onceSeen:
        isObject(onceSeen) && isSlot(onceSeen["from"]) && isSlot(onceSeen["at"])
          ? { from: onceSeen["from"], at: onceSeen["at"] }
          : null,
    });
  }
  return states;
}

/** The valid entries, as the Scheduler read them. It skipped a bad entry, and a second entry with the same id. */
function validSchedules(entries: readonly unknown[]): OldSchedule[] {
  const schedules: OldSchedule[] = [];
  for (const entry of entries) {
    const schedule = parseEntry(entry);
    if (schedule !== null && !schedules.some((other) => other.id === schedule.id)) schedules.push(schedule);
  }
  return schedules;
}

function parseEntry(entry: unknown): OldSchedule | null {
  if (!isObject(entry)) return null;
  const id = entry["id"];
  if (typeof id !== "string" || !idPattern.test(id)) return null;
  const name = optionalText(entry["name"]);
  if (name === null) return null;
  const repeat = parseRepeat(entry);
  if (repeat === null) return null;
  const text = optionalText(entry["text"]);
  const file = optionalText(entry["file"]);
  const prompt = optionalText(entry["prompt"]);
  if (text === null && file === null && prompt === null) return null;
  // The Scheduler refused a file of a scratch folder: it empties each week.
  if (file !== null && /^(?:\.eva[/\\])?scratch(?:[/\\]|$)/iu.test(file.replace(/^[/\\]+/u, ""))) return null;
  const enabled = "enabled" in entry ? entry["enabled"] : true;
  if (typeof enabled !== "boolean") return null;
  const until = entry["until"] ?? null;
  if (until !== null && (typeof until !== "string" || !isSlot(`${until}T00:00`))) return null;
  if (until !== null && repeat.every === null && repeat.from !== null) return null;
  return {
    id,
    name: name.slice(0, 128),
    ...repeat,
    until,
    text,
    file,
    prompt,
    model: optionalText(entry["model"]),
    enabled,
  };
}

function parseRepeat(entry: JsonObject): Pick<OldSchedule, "at" | "days" | "every" | "from"> | null {
  const has = (name: string): boolean => entry[name] !== undefined && entry[name] !== null;
  if (has("every")) {
    if (has("at") || has("days")) return null;
    const match = typeof entry["every"] === "string" ? everyPattern.exec(entry["every"]) : null;
    const from = entry["from"];
    if (match === null || !isSlot(from)) return null;
    return {
      at: null,
      days: null,
      every: { count: Number(match[1]), unit: match[2] as "h" | "d" | "w" },
      from,
    };
  }
  if (has("from")) {
    const from = entry["from"];
    if (has("at") || has("days") || !isSlot(from)) return null;
    return { at: null, days: null, every: null, from };
  }
  const at = entry["at"];
  if (typeof at !== "string" || !timePattern.test(at)) return null;
  const days = parseDays(entry["days"]);
  return days === null ? null : { at, days, every: null, from: null };
}

function parseDays(raw: unknown): number[] | null {
  if (raw === undefined || raw === null) return [0, 1, 2, 3, 4, 5, 6];
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const days = new Set<number>();
  for (const day of raw) {
    const index = typeof day === "string" ? dayNames.indexOf(day.toLowerCase()) : -1;
    if (index === -1) return null;
    days.add(index);
  }
  return [...days].sort((first, second) => first - second);
}

/** A real date and time: a day such as 30 February fails. */
function isSlot(value: unknown): value is string {
  if (typeof value !== "string" || !slotPattern.test(value)) return false;
  const moment = new Date(`${value}:00Z`);
  return !Number.isNaN(moment.getTime()) && moment.toISOString().slice(0, 16) === value;
}

function slotOrNull(value: unknown): string | null {
  return isSlot(value) ? value : null;
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
