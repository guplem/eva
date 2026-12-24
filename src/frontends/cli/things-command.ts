/**
 * `eva things`: every operation on the person's Things, or with `--eva` on Eva's own work (#1417), on the vault of
 * this machine (#1411). It needs no running Eva: `ThingsService` reads the files again on each operation and writes
 * each one atomically, and Eva's vault sync commits the files as it commits any note.
 */
import { localFormats } from "../../core/settings/format-defaults.ts";
import type { HomePaths } from "../../core/settings/home.ts";
import { loadSettings } from "../../core/settings/settings.ts";
import { timePeriodValues, type GroupAvoidanceType, type TimePeriod } from "../../core/things/engine/models.ts";
import { Dependency, Thing } from "../../core/things/engine/thing.ts";
import { inMinutes, type ZonedDate } from "../../core/things/engine/zoned-date.ts";
import { findNeed } from "../../core/things/needs-file.ts";
import { checkOutsideNext, importOutsideThings, type PickSide } from "../../core/things/outside-import.ts";
import { parseScheduleWindows } from "../../core/things/schedule-text.ts";
import type { ThingEntry } from "../../core/things/thing-scan.ts";
import {
  dateToFileText,
  durationToFileText,
  parseFileDate,
  parseFileDuration,
  parseImportance,
} from "../../core/things/thing-values.ts";
import {
  dueSoon,
  matchesState,
  thingStateFilters,
  viewThing,
  type ThingStateFilter,
  type ThingView,
} from "../../core/things/thing-view.ts";
import { ThingsService, type ThingsOverview } from "../../core/things/things-service.ts";
import type { Pick, SessionView } from "../../core/things/things-session.ts";
import type { ThingChanges } from "../../core/things/thing-writer.ts";
import type { EvaWorkFields } from "../../core/things/eva-work-runner.ts";
import {
  evaWorkChanges,
  evaWorkOf,
  writeEvaWork,
  type EvaWorkHeader,
  type ThingForm,
} from "../../core/things/thing-requests.ts";
import { systemClock } from "../../shared/clock.ts";
import { isEvaError } from "../../shared/errors.ts";
import { readTextTolerant } from "../../shared/files.ts";
import { exitCodes } from "../../shared/exit-codes.ts";
import { thingsReportLimit } from "../../core/things/things-changed.ts";
import { noticeThingsChanged } from "./client.ts";
import { writeLine, type CliHost } from "./host.ts";
import { runningClient } from "./local-commands.ts";
import { thingsUsageText, type ThingsCommand } from "./things-arguments.ts";

/** A value of an option that the command cannot read. The command changes nothing then. */
class UsageProblem extends Error {}

type Json = Record<string, unknown>;

interface Output {
  readonly json: Json;
  readonly text: readonly string[];
  /** Default: clean. An import with a Thing that failed exits with crash, so a script sees it. */
  readonly exitCode?: number;
}

/** Runs one `eva things` command, and gives the exit code. */
export async function runThings(host: CliHost, paths: HomePaths, command: ThingsCommand): Promise<number> {
  const config = loadSettings(paths).config;
  if (config.vaultPath === null)
    return fail(host, command, "no_vault", "No vault is configured. Run `eva setup` first.", exitCodes.badConfig);
  // The setting when it is a zone that the computer knows, else the computer's own zone.
  const zone = localFormats(undefined, config.timeZone ?? undefined).timeZone;
  // What this command writes, so a running Eva can follow at once (#1426).
  const written = new Set<string>();
  const wrote = { session: false };
  const things = new ThingsService({
    vaultPath: config.vaultPath,
    // `--eva` works on Eva's own work, in `.eva/Things/` (#1417).
    owner: command.eva ? "eva" : "person",
    clock: systemClock,
    timeZone: () => zone,
    onChange: (entry) => written.add(entry.path),
    onSessionChange: () => {
      wrote.session = true;
    },
  });
  try {
    const output = run(things, command, (path) => written.add(path));
    if (command.json) writeLine(host, JSON.stringify(output.json, null, 2));
    else writeLine(host, output.text.join("\n"));
    return output.exitCode ?? exitCodes.clean;
  } catch (error) {
    if (error instanceof UsageProblem)
      return fail(host, command, "usage", `${error.message}\n\n${thingsUsageText}`, exitCodes.badConfig);
    if (isEvaError(error)) return fail(host, command, error.code, error.message, exitCodes.crash);
    throw error;
  } finally {
    // Also after a failure: a step before it may have written a file.
    if (written.size > 0 || wrote.session) await tellRunningEva(host, paths, [...written]);
  }
}

/** With Eva stopped, nobody waits for the change: her next start reads every file. */
async function tellRunningEva(host: CliHost, paths: HomePaths, written: readonly string[]): Promise<void> {
  const client = runningClient(host, paths);
  if (client !== null) await noticeThingsChanged(client, { paths: written.slice(0, thingsReportLimit) });
}

function fail(host: CliHost, command: ThingsCommand, code: string, message: string, exitCode: number): number {
  host.writeError(command.json ? `${JSON.stringify({ error: { code, message } })}\n` : `${message}\n`);
  return exitCode;
}

/** [wrote] hears each path of a write that the service does not report, such as a field of Eva's work. */
function run(things: ThingsService, command: ThingsCommand, wrote: (path: string) => void): Output {
  const option = (name: string): string | undefined => command.options.get(name)?.at(-1);
  const many = (name: string): readonly string[] => command.options.get(name) ?? [];
  const word = command.words[0] ?? "";
  const zone = (): string => things.overview().zone;
  switch (command.action) {
    case "list": {
      const state = option("state");
      if (state !== undefined && !(thingStateFilters as readonly string[]).includes(state))
        throw new UsageProblem(`--state takes one of: ${thingStateFilters.join(", ")}.`);
      const folder = option("folder");
      const list = things.list({
        includeDeleted: true,
        includeFinished: true,
        ...(folder === undefined ? {} : { folder }),
      });
      const overview = things.overview();
      const views = list.things
        .map((entry) => viewThing(overview, entry))
        .filter((view) => matchesState(view, (state as ThingStateFilter | undefined) ?? null))
        // Lists hide a finished Thing by default (#1410), as `ThingsService.list` does.
        .filter((view) => state !== undefined || view.completion !== "fullyFinished");
      const evaWork = (view: ThingView): Json => ({ ...view, evaWork: evaWorkOf(things, view.path) });
      return {
        json: { things: things.owner === "eva" ? views.map(evaWork) : views, broken: list.broken },
        text: [
          ...(views.length === 0 ? ["No Thing matches."] : views.map(thingLine)),
          ...list.broken.map((broken) => `⚠ ${broken.path}: ${broken.reason}`),
        ],
      };
    }
    case "show":
      return thingOutput(things, things.get(word));
    case "sorted": {
      const time = option("time");
      const available = time === undefined ? undefined : duration(time, "--time");
      const sorted = things.sorted(available);
      const overview = things.overview();
      // Each state is for the same time as the list.
      const views = sorted.map((entry) => viewThing(overview, entry, available));
      return {
        json: { things: views },
        text: views.length === 0 ? ["No Thing can be done now."] : views.map(thingLine),
      };
    }
    case "next":
      return pickOutput(
        things,
        things.pickActive({ firstOfSession: command.switches.has("session-start"), avoid: many("avoid") }),
      );
    case "active": {
      const set = option("set");
      if (set !== undefined && command.switches.has("clear")) throw new UsageProblem("Use --set or --clear, not both.");
      const session =
        set !== undefined
          ? things.setActive(set)
          : command.switches.has("clear")
            ? things.setActive(null)
            : things.session();
      return activeOutput(things, session.active);
    }
    case "add": {
      const name = option("name");
      if (name === undefined) throw new UsageProblem("A new Thing needs --name.");
      const folder = option("folder");
      const fields = thingChanges(things, command, null, zone());
      const header = evaWorkOptions(things, command);
      const created = things.create({ name, fields, ...(folder === undefined ? {} : { folder }) });
      return thingOutput(things, withEvaWork(things, created.path, header, wrote));
    }
    case "edit": {
      const header = evaWorkOptions(things, command);
      const entry = things.get(word);
      const changes = thingChanges(things, command, entry.thing, zone());
      if (Object.keys(changes).length === 0 && Object.keys(header).length === 0)
        throw new UsageProblem("Name at least one field to change.");
      const edited = Object.keys(changes).length === 0 ? entry : things.edit(word, changes);
      return thingOutput(things, withEvaWork(things, edited.path, header, wrote));
    }
    case "move": {
      const to = option("to");
      if (to === undefined) throw new UsageProblem("Name the folder with --to.");
      return thingOutput(things, things.move(word, to));
    }
    case "complete": {
      const at = option("at");
      const date = at === undefined ? undefined : parseDate(at, zone(), "--at");
      if (date?.isAfter(things.overview().now) === true) throw new UsageProblem("--at must not be in the future.");
      return thingOutput(things, things.complete(word, date));
    }
    case "uncomplete": {
      const entry = things.get(word);
      const at = option("at");
      const date = at === undefined ? entry.thing.lastCompletionDate : parseDate(at, zone(), "--at");
      if (date === null) throw new UsageProblem("This Thing has no completion to remove.");
      if (!entry.thing.completionDates.some((done) => done.isAtSameMomentAs(date)))
        throw new UsageProblem("This Thing has no completion at that date. `eva things show` lists them.");
      return thingOutput(things, things.removeCompletion(word, date));
    }
    case "reject": {
      const entry = things.get(word);
      return thingOutput(things, things.reject(word, thingChanges(things, command, entry.thing, zone())));
    }
    case "delete":
      return thingOutput(things, things.delete(word));
    case "restore":
      return thingOutput(things, things.restore(word));
    case "session":
      return sessionOutput(things, things.session());
    case "session start":
      return pickOutput(things, things.startSession(duration(command.words.join(" "), "The length")));
    case "session change":
      return sessionOutput(things, changeSession(things, command));
    case "session end":
      return sessionOutput(things, things.endSession({ clearActive: command.switches.has("not-finished") }));
    case "needs":
      return needsOutput(things.needs());
    case "needs add":
      return needsOutput(things.saveNeed(word, command.words.slice(1).join(" ")));
    case "needs edit":
      requireNeed(things, word);
      return needsOutput(things.saveNeed(word, command.words.slice(1).join(" ")));
    case "needs remove":
      requireNeed(things, word);
      return needsOutput(things.removeNeed(word));
    case "snapshot": {
      const overview = things.overview();
      const json = snapshot(overview, things.session());
      return { json, text: [JSON.stringify(json, null, 2)] };
    }
    case "due-soon": {
      const overview = things.overview();
      const due = dueSoon(overview.entries, overview.now).map((item) => ({
        daysLeft: item.daysLeft,
        startDay: item.startDay,
        thing: viewThing(overview, item.entry),
      }));
      return {
        json: { things: due },
        text:
          due.length === 0
            ? ["No Thing is due soon."]
            : due.map((item) => `${daysLeftText(item.daysLeft)}  ${thingLine(item.thing)}`),
      };
    }
    case "import": {
      const folders: Record<string, string> = {};
      for (const pair of many("folder")) {
        const split = pair.lastIndexOf("=");
        if (split <= 0 || split === pair.length - 1)
          throw new UsageProblem(
            `--folder takes <group>=<folder>, such as Work=Projects/2026-01-01-0000-work: "${pair}".`,
          );
        folders[pair.slice(0, split).trim()] = pair.slice(split + 1).trim();
      }
      const settings = option("settings");
      const active = option("active");
      const result = importOutsideThings(things, {
        list: jsonFile(word),
        folders,
        ...(settings === undefined ? {} : { settings: jsonFile(settings) }),
        ...(active === undefined ? {} : { active: jsonFile(active) }),
        dryRun: command.switches.has("dry-run"),
      });
      const verb = command.switches.has("dry-run") ? "Would create" : "Created";
      return {
        ...(result.failed.length > 0 ? { exitCode: exitCodes.crash } : {}),
        json: { ...result },
        text: [
          ...result.groups.map(
            (group) =>
              `${group.name ?? group.id} -> ${group.folder}: ${verb.toLowerCase()} ${String(group.create)}, skip ${String(group.skip)}`,
          ),
          `${verb} ${String(result.created.length)}, skipped ${String(result.skipped.length)}, failed ${String(result.failed.length)}.`,
          ...result.failed.map((failure) => `⚠ ${failure.name}: ${failure.message}`),
          ...result.warnings.map((warning) => `⚠ ${warning}`),
        ],
      };
    }
    case "import-check": {
      const check = checkOutsideNext(things, jsonFile(word), command.switches.has("session-start"));
      const side = (pick: PickSide): string => pick.name ?? pick.id ?? `nothing (${pick.reason ?? "no reason"})`;
      return {
        json: { ...check },
        text: [
          `${check.same ? "Same" : "Different"} for ${String(check.availableMinutes)} minutes.`,
          `Outside: ${side(check.outside)}`,
          `Eva: ${side(check.eva)}`,
        ],
      };
    }
  }
}

// Reading the options.

/** The JSON in the file at [path]. A missing file or bad JSON changes nothing. */
function jsonFile(path: string): unknown {
  const text = readTextTolerant(path);
  if (text === null) throw new UsageProblem(`Eva cannot read the file "${path}".`);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new UsageProblem(`The file "${path}" is not JSON.`);
  }
}

/** Refuses a name that the list of Needs does not have, so a typing error never adds a new Need. */
function requireNeed(things: ThingsService, name: string): void {
  if (findNeed(things.needs(), name) === undefined)
    throw new UsageProblem(`No Need has the name "${name}". \`eva things needs\` lists them.`);
}

function duration(text: string, what: string): number {
  try {
    return parseFileDuration(text);
  } catch {
    throw new UsageProblem(`${what} must be a duration with units, such as 45m or 1h 30m: "${text}".`);
  }
}

function parseDate(text: string, zone: string, what: string): ZonedDate {
  try {
    return parseFileDate(text, zone);
  } catch {
    throw new UsageProblem(`${what} must be a date, such as 2026-12-31 or 2026-12-31T09:00: "${text}".`);
  }
}

function wholeNumber(text: string, what: string, minimum: number): number {
  const value = /^\d+$/u.test(text.trim()) ? Number(text.trim()) : Number.NaN;
  if (!Number.isInteger(value) || value < minimum)
    throw new UsageProblem(`${what} must be a whole number, ${String(minimum)} or more.`);
  return value;
}

function timePeriod(text: string, what: string): TimePeriod {
  const name = text === "any-time" ? "anyTime" : text;
  if (!Object.hasOwn(timePeriodValues, name))
    throw new UsageProblem(`${what} takes one of: total, any-time, minute, hour, day, week, month, year.`);
  return name as TimePeriod;
}

function importance(text: string, what: string): number {
  try {
    return parseImportance(text);
  } catch {
    throw new UsageProblem(`${what} takes one of: negligible, desirable, mandatory, critical.`);
  }
}

/** A Thing with the defaults of the original, for the durations of a new Thing. */
const newThing = new Thing({ groupId: "" });

const clearable = ["description", "start", "finish", "schedule", "needs", "dependencies"] as const;
/** The fields of Eva's work that `--clear` takes, with `--eva` only (#1417). */
const evaWorkClearable = ["model", "text", "file"] as const;
const evaWorkOptionNames = ["model", "enabled", "text", "file"] as const;

/** The header keys of Eva's work that the options set, checked before any write. */
function evaWorkOptions(things: ThingsService, command: ThingsCommand): EvaWorkHeader {
  const option = (name: string): string | undefined => command.options.get(name)?.at(-1);
  const cleared = clearedFields(command).filter((field) => (evaWorkClearable as readonly string[]).includes(field));
  const named = [...evaWorkOptionNames.filter((name) => option(name) !== undefined), ...cleared];
  if (named.length === 0) return {};
  if (!command.eva)
    throw new UsageProblem(
      `${named.map((name) => `--${name}`).join(", ")}: these work only on Eva's work, with --eva.`,
    );
  const enabled = option("enabled");
  if (enabled !== undefined && enabled !== "true" && enabled !== "false")
    throw new UsageProblem("--enabled takes true or false.");
  const form: ThingForm = {
    ...(option("model") === undefined ? {} : { model: option("model") }),
    ...(enabled === undefined ? {} : { enabled: enabled === "true" }),
    ...(option("text") === undefined ? {} : { text: option("text") }),
    ...(option("file") === undefined ? {} : { file: option("file") }),
    ...Object.fromEntries(cleared.map((field) => [field, null])),
  };
  try {
    return evaWorkChanges(things, form);
  } catch (error) {
    if (isEvaError(error, "thing_invalid")) throw new UsageProblem(error.message);
    throw error;
  }
}

/** Writes the header keys of Eva's work, and answers the Thing as it is now. */
function withEvaWork(
  things: ThingsService,
  path: string,
  header: EvaWorkHeader,
  wrote: (path: string) => void,
): ThingEntry {
  if (Object.keys(header).length === 0) return things.get(path);
  const entry = writeEvaWork(things, path, header);
  wrote(entry.path);
  return entry;
}

/** Each field that `--clear` names. */
function clearedFields(command: ThingsCommand): string[] {
  return (command.options.get("clear") ?? []).flatMap((value) => value.split(",").map((part) => part.trim()));
}

/** The changes that the options of [command] ask for. [current] is the Thing before them, or null for a new one. */
function thingChanges(
  things: ThingsService,
  command: ThingsCommand,
  current: Thing | null,
  zone: string,
): ThingChanges {
  const option = (name: string): string | undefined => command.options.get(name)?.at(-1);
  const many = (name: string): readonly string[] => command.options.get(name) ?? [];
  const changes: Record<string, unknown> = {};
  const name = option("name");
  if (name !== undefined && current !== null) changes["name"] = name;
  const description = option("description");
  if (description !== undefined) changes["description"] = description;
  const level = option("importance");
  if (level !== undefined) changes["importance"] = importance(level, "--importance");
  const durationMin = option("duration-min");
  if (durationMin !== undefined) changes["durationMin"] = duration(durationMin, "--duration-min");
  const durationMax = option("duration-max");
  if (durationMax !== undefined) changes["durationMax"] = duration(durationMax, "--duration-max");
  const start = option("start");
  if (start !== undefined) changes["startDate"] = parseDate(start, zone, "--start");
  const finish = option("finish");
  if (finish !== undefined) changes["finishDate"] = parseDate(finish, zone, "--finish");
  const repetitions = option("repetitions");
  if (repetitions !== undefined) changes["repetitions"] = wholeNumber(repetitions, "--repetitions", 1);
  const repetitionsUnit = option("repetitions-unit");
  if (repetitionsUnit !== undefined) changes["repetitionsUnit"] = timePeriod(repetitionsUnit, "--repetitions-unit");
  const wait = option("wait");
  if (wait !== undefined) changes["wait"] = wholeNumber(wait, "--wait", 0);
  const waitUnit = option("wait-unit");
  if (waitUnit !== undefined) changes["waitUnit"] = timePeriod(waitUnit, "--wait-unit");
  if (many("schedule").length > 0) {
    try {
      changes["weeklySchedule"] = parseScheduleWindows(many("schedule"), current?.weeklySchedule ?? null);
    } catch (error) {
      throw new UsageProblem((error as Error).message);
    }
  }
  const cleared = clearedFields(command);
  const known: readonly string[] = [...clearable, ...(command.eva ? evaWorkClearable : [])];
  for (const field of cleared)
    if (!known.includes(field) && !(evaWorkClearable as readonly string[]).includes(field))
      throw new UsageProblem(`--clear takes: ${known.join(", ")}.`);
  if (cleared.includes("description")) changes["description"] = null;
  if (cleared.includes("start")) changes["startDate"] = null;
  if (cleared.includes("finish")) changes["finishDate"] = null;
  if (cleared.includes("schedule")) changes["weeklySchedule"] = null;
  // A Need and a dependency join the ones that the Thing has. `--remove-need` and `--clear needs` take them away.
  const removedNeeds = many("remove-need").map((need) => need.trim().toLowerCase());
  const needs = [...(cleared.includes("needs") ? [] : (current?.needs ?? [])), ...many("need")].filter(
    (need) => !removedNeeds.includes(need.trim().toLowerCase()),
  );
  if (many("need").length > 0 || removedNeeds.length > 0 || cleared.includes("needs")) changes["needs"] = needs;
  const removedThings = many("remove-dependency").map((reference) => idOf(things, reference));
  const added = [
    ...many("depends-on").map((reference) => [reference, "temporallyFinished"] as const),
    ...many("depends-on-fully").map((reference) => [reference, "fullyFinished"] as const),
  ].map(([reference, criteria]) => Dependency.ofThing(things.get(reference).thing, criteria, current?.id ?? null));
  if (added.length > 0 || removedThings.length > 0 || cleared.includes("dependencies")) {
    const kept = (cleared.includes("dependencies") ? [] : (current?.dependencies ?? [])).filter(
      (dependency) =>
        !removedThings.includes(dependency.thingId) && !added.some((other) => other.thingId === dependency.thingId),
    );
    // One dependency for each Thing: the last option for it wins.
    const unique = added.filter(
      (dependency, index) => !added.slice(index + 1).some((later) => later.thingId === dependency.thingId),
    );
    changes["dependencies"] = [...kept, ...unique];
  }
  // The app's editor never lets the minimum pass the maximum, and the engine does not check it.
  const minimum = (changes["durationMin"] as number | undefined) ?? current?.durationMin ?? newThing.durationMin;
  const maximum = (changes["durationMax"] as number | undefined) ?? current?.durationMax ?? newThing.durationMax;
  const durationChanges = "durationMin" in changes || "durationMax" in changes;
  if (durationChanges && minimum > maximum)
    throw new UsageProblem("The minimum duration must not be longer than the maximum.");
  return changes;
}

/** The id of the Thing of [reference], or [reference] itself when no Thing has it: a dependency can outlive its Thing. */
function idOf(things: ThingsService, reference: string): string {
  try {
    return things.get(reference).thing.id ?? reference;
  } catch (error) {
    if (isEvaError(error, "thing_not_found")) return reference;
    throw error;
  }
}

const avoidanceWords: Readonly<Record<string, GroupAvoidanceType>> = {
  deprioritize: "deprioritize",
  avoid: "avoid",
  "completely-avoid": "completelyAvoid",
};

function changeSession(things: ThingsService, command: ThingsCommand): SessionView {
  const option = (name: string): string | undefined => command.options.get(name)?.at(-1);
  const many = (name: string): readonly string[] => command.options.get(name) ?? [];
  const before = things.session().session;
  const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
  // Each folder as the session keeps it, read before the first write: a refused folder changes nothing.
  const avoidFolders = many("avoid-folder").map((folder) => things.folderPath(folder));
  const preferFolders = many("prefer-folder").map((folder) => things.folderPath(folder).toLowerCase());
  const avoidance = option("avoidance");
  if (avoidance !== undefined && !Object.hasOwn(avoidanceWords, avoidance))
    throw new UsageProblem("--avoidance takes one of: deprioritize, avoid, completely-avoid.");
  const minimumWord = option("minimum-importance");
  // Read before the first write, so a bad value changes nothing.
  const minimum = minimumWord === undefined ? undefined : importance(minimumWord, "--minimum-importance");
  const short = command.switches.has("short-first");
  const notShort = command.switches.has("no-short-first");
  if (short && notShort) throw new UsageProblem("Use --short-first or --no-short-first, not both.");
  const changesUnmet =
    command.switches.has("clear-unmet-needs") || many("unmet-need").length > 0 || many("met-need").length > 0;
  const changesFolders = many("avoid-folder").length > 0 || many("prefer-folder").length > 0;
  if (!changesUnmet && !changesFolders && avoidance === undefined && minimum === undefined && !short && !notShort)
    throw new UsageProblem("Name at least one change of the session.");
  let view = things.session();
  if (changesUnmet) {
    const kept = command.switches.has("clear-unmet-needs") ? [] : before.unmetNeeds;
    const unmet = [...kept, ...many("unmet-need")].filter((need) => !many("met-need").some((met) => same(met, need)));
    view = things.setUnmetNeeds(unmet);
  }
  if (changesFolders || avoidance !== undefined || minimum !== undefined || short || notShort) {
    const avoided = [...before.avoidedGroups, ...avoidFolders].filter(
      (folder) => !preferFolders.includes(folder.toLowerCase()),
    );
    view = things.setSessionSettings({
      ...(changesFolders ? { avoidedGroups: avoided } : {}),
      ...(avoidance === undefined ? {} : { groupAvoidanceType: avoidanceWords[avoidance] }),
      ...(minimum === undefined ? {} : { minimumImportanceRequired: minimum }),
      ...(short || notShort ? { startSessionWithShortTask: short } : {}),
    });
  }
  return view;
}

// The output.

function thingLine(view: ThingView): string {
  const marks = [
    view.active ? "active" : null,
    view.deleted ? "deleted" : null,
    view.completion === "fullyFinished" ? "done" : null,
  ]
    .filter((mark) => mark !== null)
    .join(", ");
  return `${view.state}  ${view.name ?? ""}${marks === "" ? "" : ` [${marks}]`}  (${view.folder})  ${view.id}`;
}

function thingText(view: ThingView): string[] {
  const line = (label: string, value: string | number | null | undefined): string[] =>
    value === null || value === undefined || value === "" ? [] : [`${label}: ${String(value)}`];
  return [
    view.name ?? "",
    ...line("id", view.id),
    ...line("file", view.path),
    ...line("state", stateText(view)),
    ...line("completion", view.completion),
    ...line("active", view.active ? "yes" : null),
    ...line("deleted", view.deleted ? "yes" : null),
    ...line("importance", view.importance),
    ...line("duration", `${view.durationMin} to ${view.durationMax}`),
    ...line("start", view.startDate),
    ...line("finish", view.finishDate),
    ...line(
      "frequency",
      `${String(view.repetitions)} per ${view.repetitionsUnit}, wait ${String(view.wait)} ${view.waitUnit}`,
    ),
    ...line("schedule", view.weeklySchedule.join("; ")),
    ...line("needs", view.needs.join(", ")),
    ...view.dependencies.map(
      (dependency) =>
        `depends on: ${dependency.name ?? dependency.thingId} (${dependency.completionCriteria}${dependency.completed ? ", done" : ""})`,
    ),
    ...line("completions", view.completionDates.join(", ")),
    ...line("last rejection", view.lastRejection),
    ...line("next time", view.nextExecutionDate),
    ...(view.description === null || view.description === "" ? [] : ["", view.description]),
  ];
}

function thingOutput(things: ThingsService, entry: ThingEntry): Output {
  const overview = things.overview();
  const fresh = overview.entries.find((other) => other.path === entry.path) ?? entry;
  const view = viewThing(overview, fresh);
  const evaWork = evaWorkOf(things, fresh.path);
  if (evaWork === null) return { json: { thing: view }, text: thingText(view) };
  return { json: { thing: { ...view, evaWork } }, text: [...thingText(view), ...evaWorkText(evaWork)] };
}

/** The fields of Eva's work, as lines after the other fields. */
function evaWorkText(evaWork: EvaWorkFields): string[] {
  return [
    `enabled: ${evaWork.enabled ? "yes" : "no"}`,
    ...(evaWork.model === null ? [] : [`model: ${evaWork.model}`]),
    ...(evaWork.text === null ? [] : [`text: ${evaWork.text}`]),
    ...(evaWork.file === null ? [] : [`sends file: ${evaWork.file}`]),
  ];
}

function activeOutput(things: ThingsService, active: ThingEntry | null): Output {
  if (active === null) return { json: { thing: null }, text: ["No Thing is active."] };
  return thingOutput(things, active);
}

function pickOutput(things: ThingsService, pick: Pick): Output {
  const overview = things.overview();
  const view = pick.active === null ? null : viewThing(overview, pick.active);
  const json = { thing: view, reason: pick.reason, heldBackByUnmetNeeds: pick.heldBack };
  if (view !== null) return { json, text: thingText(view) };
  const text =
    pick.reason === "noSessionTime"
      ? ["No session time is left. Start a session with `eva things session start <duration>`."]
      : [
          "Nothing can be done now.",
          ...(pick.heldBack === 1 ? ["1 Thing waits for a Need that is not met now."] : []),
          ...(pick.heldBack > 1 ? [`${String(pick.heldBack)} Things wait for a Need that is not met now.`] : []),
        ];
  return { json, text };
}

function sessionJson(view: SessionView, zone: string): Json {
  const { session } = view;
  return {
    activeThing: session.activeThing,
    sessionStart: session.sessionStart === null ? null : dateToFileText(session.sessionStart.inZone(zone)),
    sessionDuration: session.sessionDuration === null ? null : durationToFileText(session.sessionDuration),
    remaining: durationToFileText(view.remaining),
    remainingMinutes: inMinutes(view.remaining),
    unmetNeeds: session.unmetNeeds,
    avoidedFolders: session.avoidedGroups,
    avoidance: session.groupAvoidanceType,
    minimumImportance: session.minimumImportanceRequired,
    startWithShortThing: session.startSessionWithShortTask,
    problems: view.problems,
  };
}

function sessionOutput(things: ThingsService, view: SessionView): Output {
  const overview = things.overview();
  const active = view.active === null ? null : viewThing(overview, view.active);
  const json = { session: sessionJson(view, overview.zone), active };
  const { session } = view;
  return {
    json,
    text: [
      view.remaining > 0 ? `Session: ${durationToFileText(view.remaining)} left.` : "No session runs.",
      `Active: ${active === null ? "none" : `${active.name ?? ""}  ${active.id}`}`,
      `Needs not met: ${session.unmetNeeds.length === 0 ? "none" : session.unmetNeeds.join(", ")}`,
      `Avoided folders: ${session.avoidedGroups.length === 0 ? "none" : `${session.avoidedGroups.join(", ")} (${session.groupAvoidanceType})`}`,
      `Minimum importance: ${String(session.minimumImportanceRequired)}`,
      `Start with a short Thing: ${session.startSessionWithShortTask ? "yes" : "no"}`,
      ...view.problems.map((problem) => `⚠ ${problem}`),
    ],
  };
}

function needsOutput(needs: readonly { readonly name: string; readonly sentence: string }[]): Output {
  return {
    json: { needs },
    text:
      needs.length === 0
        ? ["No Need yet."]
        : needs.map((need) => `- ${need.name}${need.sentence === "" ? "" : `: ${need.sentence}`}`),
  };
}

function daysLeftText(daysLeft: number): string {
  if (daysLeft === 0) return "due today";
  const days = Math.abs(daysLeft);
  return `${days === 1 ? "1 day" : `${String(days)} days`} ${daysLeft < 0 ? "late" : "left"}`;
}

/** One JSON of everything that a page shows: the Things that are not finished or deleted, the session and more. */
function snapshot(overview: ThingsOverview, session: SessionView): Json {
  const views = overview.entries.map((entry) => viewThing(overview, entry));
  return {
    zone: overview.zone,
    now: dateToFileText(overview.now),
    session: sessionJson(session, overview.zone),
    needs: overview.needs,
    things: views.filter((view) => !view.deleted && view.completion !== "fullyFinished"),
    dueSoon: dueSoon(overview.entries, overview.now).map((item) => ({
      daysLeft: item.daysLeft,
      startDay: item.startDay,
      id: item.entry.thing.id,
    })),
    broken: overview.broken,
  };
}

/** The state of [view] with its reasons: the reason of the engine, and the Needs that the session does not meet. */
function stateText(view: ThingView): string {
  const reasons = [
    ...(view.blockReason === null ? [] : [view.blockReason]),
    ...(view.unmetNeeds.length === 0 ? [] : [`needs ${view.unmetNeeds.join(", ")}`]),
  ];
  return reasons.length === 0 ? view.state : `blocked (${reasons.join("; ")})`;
}
