/**
 * The `.thing.md` file: a YAML header with the stored field names of the original, and the description as the
 * body. The name is the file name. The format is in `docs/things-files.md`.
 */
import { isMap, parseDocument, Scalar, type Document } from "yaml";
import { thingFromMap, type StoredMap, type StoredValue } from "./engine/stored.ts";
import type { Thing } from "./engine/thing.ts";
import { parseStoredDate, type ZonedDate } from "./engine/zoned-date.ts";
import {
  dateToFileText,
  durationToFileText,
  enumName,
  enumValue,
  finishedStatuses,
  importanceToFile,
  parseFileDate,
  parseFileDuration,
  parseImportance,
  timePeriods,
} from "./thing-values.ts";

export const thingFileSuffix = ".thing.md";

const openingFence = /^\uFEFF?---[ \t]*\r?\n/u;
const closingFence = /^---[ \t]*(?:\r?\n|$)/mu;

const dateKeys = new Set([
  "deletionDate",
  "startDate",
  "finishDate",
  "lastRejection",
  "lastUpdateOfDependants",
  "updateDate",
]);
const durationKeys = new Set(["durationMin", "durationMax"]);
const unitKeys = new Set(["repetitionsUnit", "waitUnit"]);
/** Keys that the header never holds: the folder is the group, the body is the description. The name is the file
 * name, and the header holds it only when the file name cannot. */
const notInHeader = new Set(["groupId", "description", "documentType", "creationId"]);

/** The start of the id of a file whose header has none: `path:` and its vault path. No UUID starts so. */
export const provisionalIdPrefix = "path:";

/** What a read needs besides the text. */
export interface ThingFileContext {
  /** The file name without `.thing.md`. */
  readonly name: string;
  readonly groupId: string;
  readonly zone: string;
  /** The id when the header has none. */
  readonly provisionalId: string;
  /** The group of the Thing with [thingId], or null when no file has that id. */
  readonly groupOf: (thingId: string) => string | null;
  /** True when another file holds the id of this header: this file then gets the provisional id. */
  readonly idTakenElsewhere?: boolean;
}

export interface ThingFileParts {
  /** The header as YAML text, or null when the file has none. */
  readonly header: string | null;
  readonly body: string;
}

/** The header and the body. Each fence is a whole line, so a `---` inside a value never ends the header. */
export function splitThingFile(text: string): ThingFileParts {
  const opening = openingFence.exec(text);
  if (opening === null) return { header: null, body: text.replace(/^\uFEFF/u, "") };
  const rest = text.slice(opening[0].length);
  const closing = closingFence.exec(rest);
  if (closing === null) return { header: null, body: text.replace(/^\uFEFF/u, "") };
  return { header: rest.slice(0, closing.index), body: rest.slice(closing.index + closing[0].length) };
}

function headerDocument(header: string | null): Document {
  const document = parseDocument(header ?? "", { prettyErrors: false });
  const error = document.errors[0];
  if (error !== undefined) throw new Error(`the header is not valid YAML: ${error.message.split("\n")[0] ?? ""}`);
  if (document.contents !== null && !isMap(document.contents)) throw new Error("the header is not a set of keys");
  return document;
}

/** The keys of the header. Throws when the header is not valid YAML or not a set of keys. */
export function readHeader(text: string): Record<string, unknown> {
  const value: unknown = headerDocument(splitThingFile(text).header).toJS();
  return value === null || value === undefined ? {} : (value as Record<string, unknown>);
}

/** The id that the header holds, or null. */
export function headerId(header: Readonly<Record<string, unknown>>): string | null {
  const id = header["id"];
  if (typeof id === "number") return String(id);
  return typeof id === "string" && id.trim() !== "" ? id.trim() : null;
}

function listOf(value: unknown, key: string): unknown[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${key} must be a list`);
  return value as unknown[];
}

function dependencyToStored(item: unknown, ownId: string, context: ThingFileContext): StoredMap {
  const fields: Record<string, unknown> =
    typeof item === "string" || typeof item === "number"
      ? { thingId: item }
      : typeof item === "object" && item !== null
        ? (item as Record<string, unknown>)
        : {};
  const rawId = fields["thingId"];
  const thingId = typeof rawId === "number" ? String(rawId) : rawId;
  if (typeof thingId !== "string" || thingId.trim() === "")
    throw new Error("each dependency needs the thingId of the Thing that it waits for");
  const criterion = fields["completionCriteria"] ?? "temporallyFinished";
  return {
    thingId: thingId.trim(),
    groupId: context.groupOf(thingId.trim()) ?? "",
    completionCriteria: enumValue(finishedStatuses, criterion, "completionCriteria"),
    dependantThingId: ownId,
  };
}

function scheduleEntryToStored(item: unknown, index: number): StoredValue {
  if (typeof item !== "object" || item === null || Array.isArray(item))
    throw new Error("each weeklySchedule entry needs a timeFrame and its days");
  const fields = item as Record<string, unknown>;
  const frame = fields["timeFrame"];
  if (typeof frame !== "object" || frame === null) throw new Error("each weeklySchedule entry needs a timeFrame");
  const { start, end } = frame as Record<string, unknown>;
  const time = (value: unknown): string => {
    const match = typeof value === "string" ? /^(\d{1,2}):(\d{2})$/u.exec(value.trim()) : null;
    if (match !== null && Number(match[1]) <= 23 && Number(match[2]) <= 59) return match[0];
    throw new Error(`${JSON.stringify(value)} is not a time of day such as 09:00`);
  };
  const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
  return {
    timeFrame: { start: time(start), end: time(end) },
    ...Object.fromEntries(
      days.map((day) => [day, fields[day] === true || fields[day] === "true" || fields[day] === "yes"]),
    ),
    id: typeof fields["id"] === "string" ? fields["id"] : String(index),
  };
}

/**
 * The Thing that [text] holds, in [context.zone]. Throws an `Error` whose message says what is wrong, for the
 * person to fix.
 */
export function readThingFile(text: string, context: ThingFileContext): Thing {
  const { body } = splitThingFile(text);
  const header = readHeader(text);
  const headerOwnId = headerId(header);
  const ownId = context.idTakenElsewhere === true ? null : headerOwnId;
  if (headerOwnId?.startsWith(provisionalIdPrefix) === true)
    throw new Error(`the id must not start with "${provisionalIdPrefix}": Eva keeps that form for files with no id`);
  const id = ownId ?? context.provisionalId;
  const stored: Record<string, unknown> = { ...header };
  for (const key of notInHeader) Reflect.deleteProperty(stored, key);
  stored["id"] = id;
  stored["groupId"] = context.groupId;
  // A name that a file name cannot hold lives in the header, and wins.
  const headerName = header["name"];
  stored["name"] = typeof headerName === "string" && headerName.trim() !== "" ? headerName.trim() : context.name;
  // Only blank lines go: a first line that starts with spaces, such as code, keeps them.
  const description = body.replace(/^(?:[ \t]*\r?\n)+/u, "").trimEnd();
  stored["description"] = description === "" ? null : description;
  if (header["importance"] !== undefined && header["importance"] !== null)
    stored["importance"] = parseImportance(header["importance"]);
  for (const key of durationKeys)
    if (header[key] !== undefined && header[key] !== null) stored[key] = parseFileDuration(header[key]);
  for (const key of unitKeys)
    if (header[key] !== undefined && header[key] !== null) stored[key] = enumValue(timePeriods, header[key], key);
  stored["needs"] = listOf(header["needs"], "needs").map((need) => {
    if (typeof need !== "string" || need.trim() === "") throw new Error("each need must be the name of a Need");
    return need.trim();
  });
  stored["dependencies"] = listOf(header["dependencies"], "dependencies").map((item) =>
    dependencyToStored(item, id, context),
  );
  const schedule = header["weeklySchedule"];
  if (schedule !== undefined && schedule !== null) {
    const entries = Array.isArray(schedule)
      ? schedule
      : listOf((schedule as Record<string, unknown>)["list"], "weeklySchedule");
    stored["weeklySchedule"] = { list: entries.map(scheduleEntryToStored) };
  }
  const parseDate = (value: string): ZonedDate => parseFileDate(value, context.zone);
  for (const key of dateKeys)
    if (stored[key] !== undefined && stored[key] !== null) parseFileDate(stored[key], context.zone);
  for (const date of listOf(header["completionDates"], "completionDates")) parseFileDate(date, context.zone);
  try {
    return thingFromMap(stored, parseDate).withDates((date) => date.inZone(context.zone));
  } catch (error) {
    throw new Error(
      (error as Error).message.replace(/^Unexpected value (.*) for (\w+)\.$/u, "$2 has a wrong value: $1"),
      { cause: error },
    );
  }
}

/** A stored text as it is. Any other value as JSON, which never happens with the engine's output. */
const asText = (value: StoredValue): string => (typeof value === "string" ? value : JSON.stringify(value));

const isEmpty = (value: StoredValue | undefined): boolean =>
  value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

const storedDateToFile = (value: StoredValue, zone: string): string =>
  dateToFileText(parseStoredDate(asText(value)).inZone(zone));

/** A time of day in double quotes: YAML 1.1 reads a plain `09:00` as a number. */
function quoted(text: string): Scalar {
  const scalar = new Scalar(text);
  scalar.type = Scalar.QUOTE_DOUBLE;
  return scalar;
}

/** The value of a stored field, as the header writes it. */
function headerValue(key: string, value: StoredValue, zone: string): unknown {
  if (dateKeys.has(key)) return storedDateToFile(value, zone);
  if (key === "completionDates") return (value as StoredValue[]).map((date) => storedDateToFile(date, zone));
  if (durationKeys.has(key)) return durationToFileText(Number(value));
  if (unitKeys.has(key)) return enumName(timePeriods, value);
  if (key === "importance") return importanceToFile(Number(value));
  if (key === "dependencies")
    return (value as StoredMap[]).map((dependency) => ({
      thingId: dependency["thingId"],
      completionCriteria: enumName(finishedStatuses, dependency["completionCriteria"]),
    }));
  if (key === "weeklySchedule") {
    const list = ((value as StoredMap)["list"] ?? []) as StoredMap[];
    return list.map((entry) => {
      const frame = entry["timeFrame"] as StoredMap;
      const days = Object.entries(entry).filter(([day, on]) => day !== "id" && day !== "timeFrame" && on === true);
      return {
        timeFrame: { start: quoted(asText(frame["start"] ?? null)), end: quoted(asText(frame["end"] ?? null)) },
        ...Object.fromEntries(days),
      };
    });
  }
  return value;
}

/**
 * [text] with the stored fields [changes] written into it, in the form of the header. [text] null starts a new
 * file. A null or empty value removes its key. `description` replaces the body. `name` and `groupId` are not
 * written: the file name and the folder hold them. Unknown keys, their order and their comments stay.
 */
export function writeThingFields(text: string | null, changes: StoredMap, zone: string): string {
  const parts = text === null ? { header: null, body: "" } : splitThingFile(text);
  const document = headerDocument(parts.header);
  let body = parts.body;
  for (const [key, value] of Object.entries(changes)) {
    if (key === "description") {
      body = isEmpty(value)
        ? ""
        : `${asText(value)
            .replace(/^(?:[ \t]*\r?\n)+/u, "")
            .trimEnd()}\n`;
      continue;
    }
    if (notInHeader.has(key)) continue;
    // A schedule with no entry limits nothing, as no schedule does, so the file leaves it out.
    const noSchedule = key === "weeklySchedule" && (value === null || isEmpty((value as StoredMap)["list"] ?? null));
    if (noSchedule || isEmpty(value) || key === "priority") {
      // A header with no keys holds no map, and a delete there throws (#1475).
      if (document.has(key)) document.delete(key);
    } else document.set(key, headerValue(key, value, zone));
  }
  const noKeys = document.contents === null || (isMap(document.contents) && document.contents.items.length === 0);
  // A header of comments only keeps them. YAML would print an empty map as `{}`.
  const comments = [document.commentBefore, document.comment]
    .filter((comment): comment is string => typeof comment === "string" && comment !== "")
    .map((comment) => `${comment.replace(/^/gmu, "#")}\n`)
    .join("");
  const header = noKeys ? comments : document.toString({ lineWidth: 0 });
  const result = `---\n${header}---\n${body}`;
  // A file with Windows line ends keeps them in every line.
  return text?.includes("\r\n") === true ? result.replace(/\r?\n/gu, "\r\n") : result;
}
