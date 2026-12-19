/** The small models and enums of the original engine, with their stored values. */

import { formatDisplayName } from "./text.ts";
import type { ZonedDate } from "./zoned-date.ts";

/** The unit of a repetition or a wait. */
export type TimePeriod = "minute" | "hour" | "day" | "week" | "month" | "year" | "total" | "anyTime";

export const timePeriodValues: Readonly<Record<TimePeriod, number>> = {
  minute: 0,
  hour: 1,
  day: 2,
  week: 3,
  month: 4,
  year: 5,
  total: -1,
  anyTime: -2,
};

/** What a dependency asks of the Thing that it requires. */
export type FinishedStatus = "fullyFinished" | "temporallyFinished";

export const finishedStatusValues: Readonly<Record<FinishedStatus, number>> = {
  fullyFinished: 0,
  temporallyFinished: 1,
};

/** How the prioritization treats the Things of the groups that the person avoids. */
export type GroupAvoidanceType =
  /** Importance * 0.9. */
  | "deprioritize"
  /** Importance * 0.01: shown only when nothing else is available. */
  | "avoid"
  /** Never selected. */
  | "completelyAvoid";

export const groupAvoidanceTypeValues: Readonly<Record<GroupAvoidanceType, number>> = {
  deprioritize: 0,
  avoid: 1,
  completelyAvoid: 2,
};

/** The enum whose stored value is [value], or an error, as the original's mapper. */
export function enumOf<T extends string>(values: Readonly<Record<T, number>>, value: unknown, name: string): T {
  const found = (Object.keys(values) as T[]).find((key) => values[key] === value);
  if (found === undefined) throw new Error(`Unknown value ${JSON.stringify(value)} for ${name}.`);
  return found;
}

/**
 * Why a Thing cannot be done at a moment. `blockReason` checks these in this order and returns the first that
 * applies: start date, deletion, schedule, time, next execution, completion, recent rejection, dependency.
 */
export type ThingBlockReason =
  "startDate" | "deletion" | "schedule" | "time" | "nextExecution" | "completion" | "recentRejection" | "dependency";

/** Why a Thing cannot be saved, checked in this order. */
export type ThingInvalidReason = "nameOrDescriptionRequired" | "incompatibleDependencies" | "circularDependencies";

/** The four importance levels of the app, with their exact stored values. */
export const importanceLevels = { negligible: 0, desirable: 1 / 3, mandatory: 2 / 3, critical: 1 } as const;

export type ImportanceLevel = keyof typeof importanceLevels;

/** The level whose label the app shows for [importance]. */
export function importanceLevelOf(importance: number): ImportanceLevel {
  if (importance < 0.25) return "negligible";
  if (importance < 0.5) return "desirable";
  if (importance < 0.75) return "mandatory";
  return "critical";
}

/** A Thing named by its group and its id. */
export interface ThingRef {
  readonly thingId: string;
  readonly groupId: string;
}

/** A Need: a condition that the person meets or not at a moment. */
export class NeedDefinition {
  readonly id: string;

  constructor(
    readonly name: string,
    id?: string,
  ) {
    this.id = id ?? crypto.randomUUID();
  }

  get nameFormatted(): string {
    return formatDisplayName(this.name, null, 40) ?? `ID: ${this.id}`;
  }

  /** [text] for matching: no case, no whitespace, no accents. */
  static normalizeForMatching(text: string): string {
    return text
      .toLowerCase()
      .replace(/\s+/gu, "")
      .replace(/[àáâãäå]/gu, "a")
      .replace(/[èéêë]/gu, "e")
      .replace(/[ìíîï]/gu, "i")
      .replace(/[òóôõö]/gu, "o")
      .replace(/[ùúûü]/gu, "u")
      .replace(/ñ/gu, "n")
      .replace(/ç/gu, "c");
  }

  matchesByName(other: NeedDefinition): boolean {
    return NeedDefinition.normalizeForMatching(this.name) === NeedDefinition.normalizeForMatching(other.name);
  }

  matchesName(otherName: string): boolean {
    return NeedDefinition.normalizeForMatching(this.name) === NeedDefinition.normalizeForMatching(otherName);
  }
}

/**
 * The part of a group of the original that the engine reads: its id and the Needs that it defines. Eva has no
 * groups: the folder of a Thing takes the place of its group.
 */
export class ThingGroup {
  constructor(
    readonly id: string | null,
    readonly needs: readonly NeedDefinition[] = [],
  ) {}

  getNeedById(needId: string): NeedDefinition | undefined {
    return this.needs.find((need) => need.id === needId);
  }

  /** The Need with this name, ignoring case, accents and whitespace. */
  getNeedByName(needName: string): NeedDefinition | undefined {
    return this.needs.find((need) => need.matchesName(needName));
  }

  get needIds(): string[] {
    return unique(this.needs.map((need) => need.id));
  }
}

/** How often a Thing repeats, and its finish date. */
export class FrequencyData {
  constructor(
    readonly repetitions = 1,
    readonly repetitionsUnit: TimePeriod = "total",
    readonly wait = 1,
    readonly waitUnit: TimePeriod = "day",
    /** The deadline or the end date. */
    readonly finishDate: ZonedDate | null = null,
  ) {}

  /** The Thing is expected to be done more than once: "5 times total" or "every day", not "1 time total". */
  get isRecurrent(): boolean {
    return this.repetitionsUnit !== "total" || this.repetitions > 1;
  }

  /** The Thing repeats over calendar time: "every day", not "5 times total" or "any time". */
  get isInfinite(): boolean {
    return this.repetitionsUnit !== "total" && this.repetitionsUnit !== "anyTime";
  }
}

/** The items of [items] without the later copies, in their order, as a Dart set literal keeps them. */
export function unique(items: Iterable<string>): string[] {
  return [...new Set(items)];
}
