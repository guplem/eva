/**
 * The readable forms of the values in the header of a `.thing.md` file: dates in the person's zone, durations such
 * as `1h 30m`, and enums by name. Each reader throws an `Error` with a reason that a person can act on.
 */
import { importanceLevels, timePeriodValues, finishedStatusValues, type ImportanceLevel } from "./engine/models.ts";
import {
  daysInMonth,
  microsecondsPerDay,
  microsecondsPerHour,
  microsecondsPerMinute,
  microsecondsPerSecond,
  parseStoredDate,
  ZonedDate,
  type Duration,
} from "./engine/zoned-date.ts";

const pad = (value: number, width = 2): string => String(value).padStart(width, "0");

/**
 * [date] as ISO 8601 with its offset, in its own zone, such as `2026-12-20T09:00:00+01:00`. The fraction of a second
 * shows only when it is not zero. A zone whose offset is not whole minutes gives the UTC form, so the moment stays
 * exact.
 */
export function dateToFileText(date: ZonedDate): string {
  const fraction =
    date.microsecond !== 0
      ? `.${pad(date.millisecond, 3)}${pad(date.microsecond, 3)}`
      : date.millisecond !== 0
        ? `.${pad(date.millisecond, 3)}`
        : "";
  const offset = date.timeZoneOffsetMinutes;
  const sign = offset < 0 ? "-" : "+";
  const text =
    `${pad(date.year, 4)}-${pad(date.month)}-${pad(date.day)}T${pad(date.hour)}:${pad(date.minute)}:` +
    `${pad(date.second)}${fraction}${sign}${pad(Math.trunc(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  const exact =
    Number.isInteger(offset) && date.year >= 0 && date.year <= 9999 && parseStoredDate(text).equals(date.inZone("UTC"));
  return exact ? text : date.toStoredText();
}

const fileDatePattern =
  /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d)(?:[.,](\d+))?)?)?(\s?(?:[zZ]|[+-]\d\d(?::?\d\d)?))?$/u;

/**
 * A date of the header in [zone]. A text with an offset or `Z` names one moment. A text with no offset is a time
 * in [zone], and a day with no time is the start of that day. A number is milliseconds since 1970, as the original
 * stores it.
 */
export function parseFileDate(value: unknown, zone: string): ZonedDate {
  if (typeof value === "number" && Number.isFinite(value))
    return ZonedDate.fromMicroseconds(Math.round(value) * 1000, zone);
  const text = typeof value === "string" ? value.trim() : null;
  const match = text === null ? null : fileDatePattern.exec(text);
  if (text === null || match === null)
    throw new Error(`${JSON.stringify(value)} is not a date such as 2026-12-20 or 2026-12-20T09:00`);
  const number = (index: number): number => Number(match[index] ?? "0");
  const [year, month, day] = [number(1), number(2), number(3)];
  const offset = /([+-])(\d\d):?(\d\d)?$/u.exec(match[8] ?? "");
  const wrong =
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    number(4) > 23 ||
    number(5) > 59 ||
    number(6) > 59 ||
    Number(offset?.[2] ?? 0) > 14 ||
    Number(offset?.[3] ?? 0) > 59;
  if (wrong) throw new Error(`${JSON.stringify(value)} is not a real date`);
  if (match[8] !== undefined) return parseStoredDate(text.replace(/\s(?=[zZ+-]\d*)/u, "")).inZone(zone);
  const fraction = (match[7] ?? "").slice(0, 6).padEnd(6, "0");
  return ZonedDate.of(
    zone,
    year,
    month,
    day,
    number(4),
    number(5),
    number(6),
    Number(fraction.slice(0, 3)),
    Number(fraction.slice(3)),
  );
}

const durationUnits: readonly (readonly [string, number])[] = [
  ["d", microsecondsPerDay],
  ["h", microsecondsPerHour],
  ["m", microsecondsPerMinute],
  ["s", microsecondsPerSecond],
  ["ms", 1000],
  ["us", 1],
];

/** [span] as a text such as `1h 30m`. Zero is `0m`. */
export function durationToFileText(span: Duration): string {
  if (span === 0) return "0m";
  const parts: string[] = [];
  let rest = Math.abs(span);
  for (const [unit, size] of durationUnits) {
    const count = Math.floor(rest / size);
    if (count > 0) parts.push(`${String(count)}${unit}`);
    rest -= count * size;
  }
  return `${span < 0 ? "-" : ""}${parts.join(" ")}`;
}

const durationPart = /(\d+(?:\.\d+)?)\s*(ms|us|µs|d|h|m|s)/guy;

/**
 * A duration of the header: a text such as `1h 30m`, `45m` or `90s`. A bare number is refused: `15` could mean
 * minutes, or the microseconds that the original stores.
 */
export function parseFileDuration(value: unknown): Duration {
  const text = typeof value === "string" ? value.trim() : "";
  const negative = text.startsWith("-");
  const compact = text.replace(/^-/u, "").replace(/\s+/gu, "");
  let total = 0;
  let end = 0;
  durationPart.lastIndex = 0;
  for (let match = durationPart.exec(compact); match !== null; match = durationPart.exec(compact)) {
    const unit = match[2] === "µs" ? "us" : (match[2] ?? "");
    total += Number(match[1]) * (durationUnits.find(([name]) => name === unit)?.[1] ?? 0);
    end = durationPart.lastIndex;
  }
  if (compact === "" || end !== compact.length)
    throw new Error(`${JSON.stringify(value)} is not a duration such as 45m or 1h 30m`);
  return negative ? -Math.round(total) : Math.round(total);
}

/** The stored integer of an enum: its name, or the integer itself, as the original stores it. */
export function enumValue(values: Readonly<Record<string, number>>, value: unknown, key: string): number {
  if (typeof value === "string" && Object.hasOwn(values, value)) return values[value] ?? 0;
  if (typeof value === "number" && Object.values(values).includes(value)) return value;
  throw new Error(`${key} must be one of ${Object.keys(values).join(", ")}`);
}

/** The name of a stored enum integer, or the value as it is when it has no name. */
export function enumName(values: Readonly<Record<string, number>>, value: unknown): unknown {
  return Object.keys(values).find((name) => values[name] === value) ?? value;
}

export const timePeriods: Readonly<Record<string, number>> = timePeriodValues;
export const finishedStatuses: Readonly<Record<string, number>> = finishedStatusValues;

/** Importance: a level name, such as `mandatory`, or a number from 0 to 1. */
export function parseImportance(value: unknown): number {
  if (typeof value === "string" && Object.hasOwn(importanceLevels, value))
    return importanceLevels[value as ImportanceLevel];
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : Number.NaN;
  if (typeof value === "string" && value.trim() === "") throw new Error("importance is empty");
  if (!Number.isFinite(number) || number < 0 || number > 1)
    throw new Error(`importance must be ${Object.keys(importanceLevels).join(", ")} or a number from 0 to 1`);
  return number;
}

/** The level name when [importance] is exactly one level, else the number. */
export function importanceToFile(importance: number): string | number {
  const level = (Object.keys(importanceLevels) as ImportanceLevel[]).find(
    (name) => importanceLevels[name] === importance,
  );
  return level ?? importance;
}
