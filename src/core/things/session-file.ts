/**
 * The session of an owner (D8): `Session.md`, a YAML header only. It holds the active Thing, the start and length
 * of the session, the Needs that are not met now, and the other session settings of the original.
 */
import { isMap, parseDocument } from "yaml";
import { groupAvoidanceTypeValues, type GroupAvoidanceType } from "./engine/models.ts";
import type { StoredMap } from "./engine/stored.ts";
import { parseStoredDate, type Duration, type ZonedDate } from "./engine/zoned-date.ts";
import { splitThingFile } from "./thing-file.ts";
import {
  dateToFileText,
  durationToFileText,
  enumName,
  enumValue,
  parseFileDate,
  parseFileDuration,
} from "./thing-values.ts";

export const sessionFileName = "Session.md";

export interface Session {
  /** The id of the active Thing. */
  readonly activeThing: string | null;
  readonly activeThingSetDate: ZonedDate | null;
  readonly sessionStart: ZonedDate | null;
  readonly sessionDuration: Duration | null;
  /** The names of the Needs that the person does not meet now. */
  readonly unmetNeeds: readonly string[];
  /** The folders whose Things the person avoids. */
  readonly avoidedGroups: readonly string[];
  readonly groupAvoidanceType: GroupAvoidanceType;
  readonly minimumImportanceRequired: number;
  readonly startSessionWithShortTask: boolean;
}

export const emptySession: Session = {
  activeThing: null,
  activeThingSetDate: null,
  sessionStart: null,
  sessionDuration: null,
  unmetNeeds: [],
  avoidedGroups: [],
  groupAvoidanceType: "deprioritize",
  minimumImportanceRequired: 0,
  startSessionWithShortTask: true,
};

export interface SessionRead {
  readonly session: Session;
  /** What Eva could not read. Each field that she cannot read takes its default. */
  readonly problems: readonly string[];
}

const textList = (value: unknown, key: string): string[] => {
  if (!Array.isArray(value)) throw new Error(`${key} must be a list`);
  return (value as unknown[]).filter((item): item is string => typeof item === "string" && item.trim() !== "");
};

/** The session of [text]. A missing file is [emptySession]. A broken field takes its default and a problem. */
export function parseSession(text: string | null, zone: string): SessionRead {
  if (text === null) return { session: emptySession, problems: [] };
  const problems: string[] = [];
  let header: Record<string, unknown> = {};
  const document = parseDocument(splitThingFile(text).header ?? "");
  if (document.errors.length > 0 || (document.contents !== null && !isMap(document.contents)))
    problems.push("the header of the session is not valid YAML");
  else header = (document.toJS() as Record<string, unknown> | null) ?? {};
  const field = <T>(key: string, fallback: T, read: (value: unknown) => T): T => {
    const value = header[key];
    if (value === undefined || value === null) return fallback;
    try {
      return read(value);
    } catch (error) {
      problems.push(`${key}: ${(error as Error).message}`);
      return fallback;
    }
  };
  const date = (value: unknown): ZonedDate => parseFileDate(value, zone);
  return {
    session: {
      activeThing: field("activeThing", null, (value) => (typeof value === "string" ? value : String(value))),
      activeThingSetDate: field("activeThingSetDate", null, date),
      sessionStart: field("sessionStart", null, date),
      sessionDuration: field("sessionDuration", null, parseFileDuration),
      unmetNeeds: field("unmetNeeds", [], (value) => textList(value, "unmetNeeds")),
      avoidedGroups: field("avoidedGroups", [], (value) => textList(value, "avoidedGroups")),
      groupAvoidanceType: field(
        "groupAvoidanceType",
        emptySession.groupAvoidanceType,
        (value) =>
          enumName(
            groupAvoidanceTypeValues,
            enumValue(groupAvoidanceTypeValues, value, "groupAvoidanceType"),
          ) as GroupAvoidanceType,
      ),
      minimumImportanceRequired: field("minimumImportanceRequired", 0, (value) => {
        if (typeof value !== "number") throw new Error("must be a number from 0 to 1");
        return value;
      }),
      startSessionWithShortTask: field("startSessionWithShortTask", true, (value) => {
        if (typeof value !== "boolean") throw new Error("must be true or false");
        return value;
      }),
    },
    problems,
  };
}

/**
 * [text] with the stored session fields [changes] of a user mutation written into it. The unmet Needs come by
 * group: the person's Needs are one list, so the file keeps every name once. The group of the active Thing is not
 * written: Eva finds it from the id.
 */
export function writeSessionFields(text: string | null, changes: StoredMap, zone: string): string {
  const document = parseDocument(text === null ? "" : (splitThingFile(text).header ?? ""));
  if (document.errors.length > 0 || (document.contents !== null && !isMap(document.contents)))
    return writeSessionFields(null, changes, zone);
  for (const [key, value] of Object.entries(changes)) {
    if (key === "activeThingGroup") continue;
    if (key === "unmetGroupNeeds") {
      const names = [...new Set(Object.values(value as Record<string, string[]>).flat())];
      if (names.length === 0) document.delete("unmetNeeds");
      else document.set("unmetNeeds", names);
      continue;
    }
    if (value === null || (Array.isArray(value) && value.length === 0)) {
      document.delete(key);
      continue;
    }
    if (key === "activeThingSetDate" || key === "sessionStart")
      document.set(key, dateToFileText(parseStoredDate(value as string).inZone(zone)));
    else if (key === "sessionDuration") document.set(key, durationToFileText(value as number));
    else if (key === "groupAvoidanceType") document.set(key, enumName(groupAvoidanceTypeValues, value));
    else document.set(key, value);
  }
  const empty = document.contents === null || (isMap(document.contents) && document.contents.items.length === 0);
  return `---\n${empty ? "" : document.toString({ lineWidth: 0 })}---\n`;
}
