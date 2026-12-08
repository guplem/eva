/**
 * The problems whose notice the person hid, in the machine's state folder. The file keeps
 * them across a restart, such as after an update. Each machine hides its own notices.
 */
import { readJsonTolerant, writeFileAtomic } from "../../shared/files.ts";
import type { HiddenMark, HiddenProblems } from "./alert-center.ts";

/** A missing or broken file hides nothing: the notices show again, and nothing is lost. */
export function readHiddenProblems(path: string): HiddenProblems {
  const read = readJsonTolerant(path);
  if (!read.ok || read.value === null || typeof read.value !== "object") return {};
  const { hidden } = read.value as { hidden?: unknown };
  if (hidden === null || typeof hidden !== "object") return {};
  return Object.fromEntries(Object.entries(hidden as Record<string, unknown>).filter(isMark));
}

function isLevel(value: unknown): boolean {
  return value === "warn" || value === "error";
}

/**
 * A level is a dismiss. A level with a time is a snooze (#1315). `relayed` marks a copy of the mark
 * of another machine. An older Eva skips an object mark, so the problem only shows.
 */
function isMark(entry: [string, unknown]): entry is [string, HiddenMark] {
  const mark = entry[1];
  if (isLevel(mark)) return true;
  if (mark === null || typeof mark !== "object") return false;
  const { level, until, relayed } = mark as { level?: unknown; until?: unknown; relayed?: unknown };
  if (!isLevel(level) || (relayed !== undefined && relayed !== true)) return false;
  if (until === undefined) return relayed === true;
  return typeof until === "string" && !Number.isNaN(Date.parse(until));
}

export function writeHiddenProblems(path: string, hidden: HiddenProblems): void {
  writeFileAtomic(path, `${JSON.stringify({ hidden }, null, 2)}\n`);
}
