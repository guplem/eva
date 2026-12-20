/**
 * The Things as the web app asks for them (#1412): a list of a folder, the details of one Thing, and the changes of
 * its form. Plain functions over `ThingsService`, so the web client parses no file and no value. The readers are the
 * same as the ones of `eva things`, so the web app and Eva share one set of rules.
 */
import { EvaError, isEvaError } from "../../shared/errors.ts";
import { modelAliases } from "../../shared/engine-port.ts";
import { scratchFolderOf } from "../files/scratch-folders.ts";
import { evaWorkFields, type EvaWorkFields } from "./eva-work-runner.ts";
import { standardPromptOf } from "./standard-prompts.ts";
import { timePeriodValues, type FinishedStatus, type TimePeriod } from "./engine/models.ts";
import { Dependency, Thing } from "./engine/thing.ts";
import type { Need } from "./needs-file.ts";
import { duration, type ZonedDate } from "./engine/zoned-date.ts";
import { fileVersion } from "../projects/project-file.ts";
import { thingToMap } from "./engine/stored.ts";
import { parseScheduleWindows } from "./schedule-text.ts";
import { dateToFileText, parseFileDate, parseFileDuration, parseImportance } from "./thing-values.ts";
import { daysBetween, viewThing, type ThingCompletion, type ThingView } from "./thing-view.ts";
import type { BrokenThingFile, ThingEntry } from "./thing-scan.ts";
import type { ThingChanges, ThingsOverview, ThingsService } from "./things-service.ts";

/** A Thing in a list or a view: its view, and the Needs of it that the session marks as not met now. */
export interface ThingCard extends ThingView {
  readonly unmetNeeds: readonly string[];
  /** The fields that only a Thing of Eva has (#1417), or null for a Thing of the person. */
  readonly evaWork: ShownEvaWork | null;
}

/** The fields of Eva's work on a card. */
export interface ShownEvaWork extends EvaWorkFields {
  /** True when the body is no longer the standard prompt that this Eva ships. */
  readonly standardEdited: boolean;
}

export interface ThingListAnswer {
  readonly things: readonly ThingCard[];
  readonly broken: readonly BrokenThingFile[];
}

/** Another Thing that a dependency can name. */
export interface ThingOption {
  readonly id: string;
  readonly name: string | null;
  readonly path: string;
  readonly folder: string;
}

export interface ThingDetails {
  readonly thing: ThingCard;
  /** The person's list of Needs, which the form offers. */
  readonly needs: readonly Need[];
  /** The Things that are not deleted, but this one. */
  readonly others: readonly ThingOption[];
  /** The person's time zone: each date of the form is a wall-clock time in it. */
  readonly zone: string;
  /** The version of the Thing. A change names it, so a newer change is never lost. */
  readonly version: string;
  /** False for a text in which Eva hid a secret: a save from the page would write the hidden form. */
  readonly editable: { readonly name: boolean; readonly description: boolean };
}

/**
 * The form of the web app. Each field that it names changes; a missing field stays. A date is a wall-clock time in
 * the person's zone, such as `2026-12-20T09:00`, or a text with an offset. A duration is a text such as `1h 30m`.
 */
export interface ThingForm {
  readonly name?: string | undefined;
  readonly description?: string | null | undefined;
  /** A level name, such as `critical`, or a number from 0 to 1. */
  readonly importance?: string | number | undefined;
  readonly durationMin?: string | undefined;
  readonly durationMax?: string | undefined;
  readonly startDate?: string | null | undefined;
  readonly finishDate?: string | null | undefined;
  readonly repetitions?: number | undefined;
  readonly repetitionsUnit?: string | undefined;
  readonly wait?: number | undefined;
  readonly waitUnit?: string | undefined;
  /** One text per window, such as `mon-fri 09:00-17:00`. */
  readonly weeklySchedule?: readonly string[] | undefined;
  readonly needs?: readonly string[] | undefined;
  readonly dependencies?:
    | readonly {
        readonly thingId: string;
        readonly completionCriteria: FinishedStatus;
      }[]
    | undefined;
  /** The fields of Eva's work (#1417): only a Thing of Eva takes them. Null, or an empty text, removes one. */
  readonly model?: string | null | undefined;
  readonly enabled?: boolean | undefined;
  readonly text?: string | null | undefined;
  readonly file?: string | null | undefined;
}

/** The Things below [folder], from the vault root. A finished Thing shows only with [includeFinished]: it stays where it is, hidden by default. */
export function thingList(
  things: ThingsService,
  options: { readonly folder: string; readonly includeFinished: boolean },
): ThingListAnswer {
  const list = things.list({ folder: options.folder, includeFinished: options.includeFinished });
  const overview = things.overview();
  return {
    things: list.things.map((entry) => cardOf(overview, entry.path, evaWorkOf(things, entry.path))),
    broken: list.broken,
  };
}

/** Everything that the view of the Thing of [reference] shows. */
export function thingDetails(things: ThingsService, reference: string): ThingDetails {
  const { path } = things.get(reference);
  const overview = things.overview();
  const thing = cardOf(overview, path, evaWorkOf(things, path));
  const others = overview.entries
    .filter((entry) => entry.path !== path && entry.thing.deletionDate === null && entry.thing.id !== null)
    .map((entry) => ({
      id: entry.thing.id ?? "",
      name: entry.thing.name,
      path: entry.path,
      folder: entry.thing.groupId,
    }))
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
  return {
    thing,
    needs: overview.needs,
    others,
    zone: overview.zone,
    version: thingVersion(things, path),
    editable: { name: true, description: true },
  };
}

/** [details] with each text that leaves the core redacted. A text that the redactor changes is read only. */
export function redactThingDetails(details: ThingDetails, redact: (text: string) => string): ThingDetails {
  const { thing } = details;
  const changes = (text: string | null): boolean => text !== null && redact(text) !== text;
  return {
    ...details,
    thing: redactThingCard(thing, redact),
    needs: details.needs.map((need) => ({ name: redact(need.name), sentence: redact(need.sentence) })),
    others: details.others.map((other) => ({ ...other, name: redactText(other.name, redact) })),
    editable: { name: !changes(thing.name), description: !changes(thing.description) },
  };
}

export function redactThingCard(thing: ThingCard, redact: (text: string) => string): ThingCard {
  return {
    ...thing,
    name: redactText(thing.name, redact),
    description: redactText(thing.description, redact),
    needs: thing.needs.map(redact),
    unmetNeeds: thing.unmetNeeds.map(redact),
    dependencies: thing.dependencies.map((dependency) => ({
      ...dependency,
      name: redactText(dependency.name, redact),
    })),
    evaWork:
      thing.evaWork === null
        ? null
        : {
            ...thing.evaWork,
            text: redactText(thing.evaWork.text, redact),
            file: redactText(thing.evaWork.file, redact),
          },
  };
}

const redactText = (text: string | null, redact: (text: string) => string): string | null =>
  text === null ? null : redact(text);

/**
 * The state of a page leaves out the time left in the session: a project or a case page is no session, and with no
 * session each Thing would read as "no time". The home page shows the session (#1413).
 */
const anyLength = duration({ days: 365 });

/** The fields of Eva's work of the Thing at [path], or null for a Thing of the person. */
export function evaWorkOf(things: ThingsService, path: string): EvaWorkFields | null {
  return things.owner === "eva" ? evaWorkFields(things.header(path)) : null;
}

/**
 * The card of the Thing at [path], one of the entries of [overview], with the state of a page. [evaWork] holds the
 * fields of a Thing of Eva.
 */
export function cardOf(overview: ThingsOverview, path: string, evaWork: EvaWorkFields | null = null): ThingCard {
  const entry = overview.entries.find((each) => each.path === path);
  if (entry === undefined) throw new EvaError("thing_not_found", `No Thing is at ${path}.`);
  const view = viewThing(overview, entry, anyLength);
  const unmet = overview.session.unmetNeeds.map((need) => need.trim().toLowerCase());
  return {
    ...view,
    unmetNeeds: view.needs.filter((need) => unmet.includes(need.trim().toLowerCase())),
    evaWork: shownEvaWork(evaWork, entry.thing.description),
  };
}

/** A Thing with the defaults of the original, for the durations of a new Thing. */
const newThing = new Thing({ groupId: "" });

/**
 * The changes that [form] asks for, on the Thing of [reference], or on a new Thing for null. A value that it cannot
 * read throws `thing_invalid` with a reason for the person, and nothing changes.
 */
export function thingFormChanges(things: ThingsService, reference: string | null, form: ThingForm): ThingChanges {
  const current = reference === null ? null : things.get(reference).thing;
  const zone = things.overview().zone;
  const changes: Record<string, unknown> = {};
  if (form.name !== undefined) {
    if (form.name.trim() === "") throw invalid("A Thing needs a name.");
    changes["name"] = form.name.trim();
  }
  if (form.description !== undefined)
    changes["description"] = form.description === null || form.description.trim() === "" ? null : form.description;
  if (form.importance !== undefined) changes["importance"] = read(() => parseImportance(form.importance));
  if (form.durationMin !== undefined) changes["durationMin"] = read(() => parseFileDuration(form.durationMin));
  if (form.durationMax !== undefined) changes["durationMax"] = read(() => parseFileDuration(form.durationMax));
  for (const key of ["startDate", "finishDate"] as const) {
    const value = form[key];
    if (value !== undefined) changes[key] = value === null ? null : read(() => parseFileDate(value, zone));
  }
  if (form.repetitions !== undefined) changes["repetitions"] = wholeNumber(form.repetitions, "The repetitions", 1);
  if (form.wait !== undefined) changes["wait"] = wholeNumber(form.wait, "The wait", 0);
  if (form.repetitionsUnit !== undefined) changes["repetitionsUnit"] = timePeriod(form.repetitionsUnit);
  if (form.waitUnit !== undefined) changes["waitUnit"] = timePeriod(form.waitUnit);
  if (form.weeklySchedule !== undefined) {
    const windows = form.weeklySchedule.filter((window) => window.trim() !== "");
    changes["weeklySchedule"] = read(() => parseScheduleWindows(windows, current?.weeklySchedule ?? null));
  }
  if (form.needs !== undefined) changes["needs"] = form.needs.map((need) => need.trim()).filter((need) => need !== "");
  if (form.dependencies !== undefined) changes["dependencies"] = dependencies(things, current, form.dependencies);
  // The app's editor never lets the minimum pass the maximum, and the engine does not check it.
  const minimum = (changes["durationMin"] as number | undefined) ?? current?.durationMin ?? newThing.durationMin;
  const maximum = (changes["durationMax"] as number | undefined) ?? current?.durationMax ?? newThing.durationMax;
  if (("durationMin" in changes || "durationMax" in changes) && minimum > maximum)
    throw invalid("The minimum duration must not be longer than the maximum.");
  return changes;
}

function dependencies(
  things: ThingsService,
  current: Thing | null,
  wanted: NonNullable<ThingForm["dependencies"]>,
): Dependency[] {
  const result: Dependency[] = [];
  for (const { thingId, completionCriteria } of wanted) {
    if (current !== null && thingId === current.id) throw invalid("A Thing cannot depend on itself.");
    if (result.some((dependency) => dependency.thingId === thingId)) continue;
    const kept = current?.dependencies.find((dependency) => dependency.thingId === thingId);
    // A dependency can outlive its Thing: it then counts as done, and stays until the person removes it.
    const required = findThing(things, thingId);
    if (required !== null) result.push(Dependency.ofThing(required, completionCriteria, current?.id ?? null));
    else if (kept !== undefined) result.push(kept);
    else throw invalid(`No Thing has the id ${thingId}.`);
  }
  return result;
}

function findThing(things: ThingsService, id: string): Thing | null {
  try {
    return things.get(id).thing;
  } catch (error) {
    if (isEvaError(error, "thing_not_found")) return null;
    throw error;
  }
}

const invalid = (message: string): EvaError => new EvaError("thing_invalid", message);

/** The value of [readValue], or `thing_invalid` with the reason of the reader. */
function read<Value>(readValue: () => Value): Value {
  try {
    return readValue();
  } catch (error) {
    if (isEvaError(error)) throw error;
    throw invalid(error instanceof Error ? error.message : String(error));
  }
}

function wholeNumber(value: number, what: string, minimum: number): number {
  if (!Number.isInteger(value) || value < minimum)
    throw invalid(`${what} must be a whole number, ${String(minimum)} or more.`);
  return value;
}

function timePeriod(value: string): TimePeriod {
  if (!Object.hasOwn(timePeriodValues, value))
    throw invalid(`The unit must be one of: ${Object.keys(timePeriodValues).join(", ")}.`);
  return value as TimePeriod;
}

/** One change of a Thing from a front end. A reference is an id or a vault path. */
export type ThingChange =
  | {
      readonly action: "create";
      readonly name: string;
      /** The folder from the vault root, such as the folder of a project or a case. Default: the owner's folder. */
      readonly folder?: string | undefined;
      readonly form: ThingForm;
    }
  | (ThingTarget & { readonly action: "edit" | "reject"; readonly form: ThingForm })
  | (ThingTarget & { readonly action: "complete" | "delete" | "restore" })
  /** [at] is the completion to remove, as the view gives it. */
  | (ThingTarget & { readonly action: "uncomplete"; readonly at: string });

export interface ThingTarget {
  readonly reference: string;
  /** The version of the Thing that the person saw. A change to a newer Thing throws `file_changed`. */
  readonly version?: string | undefined;
}

/**
 * Runs [change], and answers the Thing as it is now on the disk. [redact] is Eva's redactor: a change of a text in
 * which it hides a secret is refused, because the form holds only the hidden form of that text.
 */
export function applyThingChange(
  things: ThingsService,
  change: ThingChange,
  redact: (text: string) => string,
): ThingEntry {
  if (change.action === "create") {
    refuseNewSecret([change.name], change.form, redact);
    const header = evaWorkChanges(things, change.form);
    const created = things.create({
      name: change.name,
      ...(change.folder === undefined ? {} : { folder: change.folder }),
      fields: thingFormChanges(things, null, change.form),
    });
    return writeEvaWork(things, created.path, header);
  }
  const { reference } = change;
  if (change.version !== undefined && thingVersion(things, reference) !== change.version)
    throw new EvaError("file_changed", "The Thing changed since you opened it. Load it again, then redo your change.");
  switch (change.action) {
    case "edit": {
      refuseHiddenSecret(things, reference, change.form, redact);
      refuseNewSecret([], change.form, redact);
      const header = evaWorkChanges(things, change.form);
      const changes = thingFormChanges(things, reference, change.form);
      // A change of only the fields of Eva's work is no change for the engine.
      const edited = Object.keys(changes).length === 0 ? things.get(reference) : things.edit(reference, changes);
      return writeEvaWork(things, edited.path, header);
    }
    case "reject":
      refuseHiddenSecret(things, reference, change.form, redact);
      refuseNewSecret([], change.form, redact);
      return things.reject(reference, thingFormChanges(things, reference, change.form));
    case "complete":
      return things.complete(reference);
    case "uncomplete": {
      const entry = things.get(reference);
      const at = read(() => parseFileDate(change.at, things.overview().zone));
      if (!entry.thing.completionDates.some((done) => done.isAtSameMomentAs(at)))
        throw invalid("This Thing has no completion at that date.");
      return things.removeCompletion(reference, at);
    }
    case "delete":
      return things.delete(reference);
    case "restore":
      return things.restore(reference);
  }
}

function refuseHiddenSecret(
  things: ThingsService,
  reference: string,
  form: ThingForm,
  redact: (text: string) => string,
): void {
  const { thing, path } = things.get(reference);
  const evaWork = evaWorkOf(things, path);
  const hides = (text: string | null): boolean => text !== null && redact(text) !== text;
  if (
    (form.name !== undefined && hides(thing.name)) ||
    (form.description !== undefined && hides(thing.description)) ||
    (form.needs !== undefined && thing.needs.some(hides)) ||
    (form.text !== undefined && hides(evaWork?.text ?? null)) ||
    (form.file !== undefined && hides(evaWork?.file ?? null))
  )
    throw invalid("Eva hid a secret in this text, so she does not change it from the page.");
}

/** The vault sync never commits a file with a secret, so the Thing would stop syncing with no word to the person. */
function refuseNewSecret(texts: readonly string[], form: ThingForm, redact: (text: string) => string): void {
  const all = [
    ...texts,
    form.name ?? "",
    form.description ?? "",
    ...(form.needs ?? []),
    form.text ?? "",
    form.file ?? "",
  ];
  if (all.some((text) => redact(text) !== text))
    throw invalid("The text holds a secret, such as a token, so Eva does not save it.");
}

/**
 * The version of the Thing: a hash of its fields, its name and its description. Outside data stays out of it, so the
 * calendar event that Eva writes after a save is no change of the person's Thing (#1414).
 */
function thingVersion(things: ThingsService, reference: string): string {
  const { thing, path } = things.get(reference);
  const evaWork = evaWorkOf(things, path);
  return fileVersion(
    JSON.stringify({
      ...thingToMap(thing),
      name: thing.name,
      description: thing.description,
      // The fields of Eva's work are part of a Thing of Eva.
      ...(evaWork === null ? {} : { evaWork }),
    }),
  );
}

export type EvaWorkHeader = Record<string, string | boolean | null>;

/** The header keys of Eva's work that [form] sets, with null to remove one. It checks them all before any write. */
export function evaWorkChanges(things: ThingsService, form: ThingForm): EvaWorkHeader {
  const named = (["model", "enabled", "text", "file"] as const).filter((key) => form[key] !== undefined);
  if (named.length === 0) return {};
  if (things.owner !== "eva") throw invalid(`Only a Thing of Eva's work has ${named.join(", ")}.`);
  const header: EvaWorkHeader = {};
  const text = (value: string | null | undefined): string | null =>
    value === null || value === undefined || value.trim() === "" ? null : value.trim();
  if (form.model !== undefined) {
    const model = text(form.model);
    if (model !== null && !modelAliases.some((alias) => alias === model))
      throw invalid(`The model must be one of: ${modelAliases.join(", ")}.`);
    header["model"] = model;
  }
  // On is the default, so the key leaves the file.
  if (form.enabled !== undefined) header["enabled"] = form.enabled ? null : false;
  if (form.text !== undefined) header["text"] = text(form.text);
  if (form.file !== undefined) {
    const file = text(form.file);
    // A scratch folder empties each week, so the file would be gone by a later run.
    const scratch = file === null ? null : scratchFolderOf(file);
    if (scratch !== null) throw invalid(`The file is in ${scratch}/, which empties each week: pick a file outside it.`);
    header["file"] = file;
  }
  return header;
}

/** Writes the header keys of Eva's work, and answers the Thing as it is now on the disk. */
export function writeEvaWork(things: ThingsService, path: string, header: Readonly<EvaWorkHeader>): ThingEntry {
  let entry = things.get(path);
  for (const [key, value] of Object.entries(header)) entry = things.setHeaderData(entry.path, key, value);
  return entry;
}

/**
 * The fields of Eva's work as a page shows them. The page names a standard prompt only when this Eva has it.
 * `standardEdited` tells the page whether the body is that prompt as it ships, or the person's own text (#1442).
 */
function shownEvaWork(evaWork: EvaWorkFields | null, body: string | null): ShownEvaWork | null {
  if (evaWork === null) return null;
  const shipped = evaWork.standard === null ? null : standardPromptOf(evaWork.standard);
  if (shipped === null) return { ...evaWork, standard: null, standardEdited: false };
  return { ...evaWork, standardEdited: (body ?? "").replaceAll("\r\n", "\n").trim() !== shipped };
}

/** A Thing on the page of every Thing (#1440): its card, with what the search and the sorts read. */
export interface SearchCard extends ThingCard {
  /** Each completion state that the Thing fits now. The original tests each one alone, so two can fit at once. */
  readonly completions: readonly ThingCompletion[];
  /** The importance from 0 to 1, which the importance filters read. */
  readonly importanceValue: number;
  /** The last change, or null when the file has none. */
  readonly updated: string | null;
  /** The place of the Thing in the order of the prioritization of the original's search: 0 first. */
  readonly order: number;
  /** Calendar days from today to the finish day, below 0 when it has passed, or null with no finish. */
  readonly daysLeft: number | null;
  /** The name of its folder for a person, such as the name of its project. */
  readonly place: string;
}

export interface ThingSearchAnswer {
  readonly things: readonly SearchCard[];
  readonly broken: readonly BrokenThingFile[];
  /** Each folder that holds a Thing, the person's own folder first. */
  readonly places: readonly { readonly folder: string; readonly label: string }[];
  /** The folder of the Things with no project and no case, where the page adds a Thing. */
  readonly ownFolder: string;
  /** The person's Needs, and each Need that a Thing names. */
  readonly needs: readonly string[];
}

/** Every Thing of the person, also a finished and a deleted one, for the page that searches them all (#1440). */
export function thingSearchList(things: ThingsService): ThingSearchAnswer {
  const overview = things.overview();
  const { now, zone } = overview;
  const order = new Map(
    overview.entries
      .toSorted((a, b) => a.thing.compareForSorting(b.thing, now))
      .map((entry, index) => [entry.path, index]),
  );
  const cards = overview.entries.map((entry): SearchCard => {
    const { thing } = entry;
    return {
      ...cardOf(overview, entry.path, evaWorkOf(things, entry.path)),
      completions: completionsOf(thing, now),
      importanceValue: thing.importance,
      updated: thing.updateDate === null ? null : dateToFileText(thing.updateDate.inZone(zone)),
      order: order.get(entry.path) ?? 0,
      daysLeft: thing.finishDate === null ? null : daysBetween(now, thing.finishDate),
      place: placeLabel(thing.groupId, things.ownFolder),
    };
  });
  const folders = [...new Set(cards.map((card) => card.folder))].sort((a, b) =>
    a === things.ownFolder ? -1 : b === things.ownFolder ? 1 : placeLabel(a, "").localeCompare(placeLabel(b, "")),
  );
  const needs = [...overview.needs.map((need) => need.name)];
  for (const need of cards.flatMap((card) => card.needs))
    if (!needs.some((known) => known.trim().toLowerCase() === need.trim().toLowerCase())) needs.push(need);
  return {
    things: cards,
    broken: overview.broken,
    places: folders.map((folder) => ({ folder, label: placeLabel(folder, things.ownFolder) })),
    ownFolder: things.ownFolder,
    needs,
  };
}

function completionsOf(thing: Thing, now: ZonedDate): ThingCompletion[] {
  const states: [ThingCompletion, boolean][] = [
    ["notStarted", thing.notStarted(now)],
    ["ongoing", thing.ongoing(now)],
    ["temporarilyFinished", thing.temporallyFinished(now)],
    ["fullyFinished", thing.fullyFinished(now)],
  ];
  return states.filter(([, fits]) => fits).map(([state]) => state);
}

/** The name of a folder for a person: a project without its date, and the person's own folder in words. */
export function placeLabel(folder: string, ownFolder: string): string {
  if (folder === ownFolder) return "No project or case";
  const last = folder.split("/").at(-1) ?? folder;
  // A project folder starts with its date and time, and a case folder with its date.
  return last.replace(/^\d{4}-\d{2}-\d{2}-(?:\d{4}-)?/u, "") || last;
}
