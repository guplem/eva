/** A Thing and its state: `ThingFS`, `Dependency` and `ThingLookup` of the original. */
import { warning } from "./core-log.ts";
import { compareDoubles, compareInts, compareStrings, dartRound, dartSort } from "./dart.ts";
import {
  FrequencyData,
  type FinishedStatus,
  type GroupAvoidanceType,
  type ThingBlockReason,
  type ThingInvalidReason,
  type ThingRef,
  type TimePeriod,
} from "./models.ts";
import type { WeeklySchedule } from "./schedule.ts";
import { formatDisplayName, trimToNull } from "./text.ts";
import type { ZonedDate } from "./zoned-date.ts";
import {
  civilMicroseconds,
  calendarFields,
  daysInMonth,
  duration,
  inMinutes,
  inSeconds,
  isLeapYear,
  type Duration,
} from "./zoned-date.ts";

/** A dependency of a Thing on another Thing, which it requires. */
export class Dependency {
  constructor(
    /** The id of the required Thing. */
    readonly thingId: string,
    /** The group id of the required Thing. */
    readonly groupId: string,
    readonly completionCriteria: FinishedStatus,
    /** The id of the Thing that has this dependency. It keeps each dependency unique. */
    readonly dependantThingId: string | null = null,
  ) {}

  static ofThing(thing: Thing, completionCriteria: FinishedStatus, dependantThingId: string | null = null): Dependency {
    return new Dependency(requireId(thing), thing.groupId, completionCriteria, dependantThingId);
  }

  get thingReference(): ThingRef {
    return { thingId: this.thingId, groupId: this.groupId };
  }

  copyWith(changes: {
    readonly completionCriteria?: FinishedStatus;
    readonly dependantThingId?: string | null;
  }): Dependency {
    return new Dependency(
      this.thingId,
      this.groupId,
      changes.completionCriteria ?? this.completionCriteria,
      changes.dependantThingId === undefined ? this.dependantThingId : changes.dependantThingId,
    );
  }

  /**
   * Whether [requiredThing] meets the criterion at [date]. A missing Thing (deleted, or out of reach) counts as
   * completed, so it does not block the dependant.
   */
  isCompleted(requiredThing: Thing | null | undefined, date: ZonedDate): boolean {
    if (requiredThing === null || requiredThing === undefined) {
      warning(
        `Dependency Thing not found (thingId: ${this.thingId}, groupId: ${this.groupId}). Treating as completed to avoid blocking dependant Thing.`,
      );
      return true;
    }
    switch (this.completionCriteria) {
      case "fullyFinished":
        return requiredThing.fullyFinished(date);
      case "temporallyFinished":
        return requiredThing.temporallyOrFullyFinished(date);
    }
  }

  /** The value of this dependency, for Dart's value equality. */
  get key(): string {
    return JSON.stringify([this.thingId, this.groupId, this.completionCriteria, this.dependantThingId]);
  }
}

/** The items of [items] without later copies of an equal value, as a Dart set keeps them. */
export function uniqueDependencies(items: Iterable<Dependency>): Dependency[] {
  const byKey = new Map<string, Dependency>();
  for (const item of items) if (!byKey.has(item.key)) byKey.set(item.key, item);
  return [...byKey.values()];
}

const lookupKey = (groupId: string, thingId: string): string => `${groupId}\u0000${thingId}`;

/**
 * Finds a Thing by its group and its id. A Thing id is unique only inside its group. A caller that checks many
 * Things builds one lookup and passes it to each check: building one walks every Thing.
 */
export class ThingLookup {
  /** How many lookups the program has built. A test reads it to check that one call builds one lookup. */
  static buildCount = 0;

  readonly #byGroupAndId = new Map<string, Thing>();
  // Kept only for [isBuiltFrom].
  readonly #things: Iterable<Thing>;

  /** A Thing with no id is left out: nothing can refer to it. */
  constructor(things: Iterable<Thing>) {
    this.#things = things;
    for (const thing of things)
      if (thing.id !== null) this.#byGroupAndId.set(lookupKey(thing.groupId, thing.id), thing);
    ThingLookup.buildCount++;
  }

  /**
   * Whether this lookup was built from the object [things]. A lookup of other Things would answer for them, and
   * nothing in the result would show it. It compares the object, not the content: build a new lookup after the set
   * changes.
   */
  isBuiltFrom(things: Iterable<Thing>): boolean {
    return this.#things === things;
  }

  /** Refuses a lookup built from another set, as the original's assert does. */
  static check(lookup: ThingLookup | undefined, allThings: Iterable<Thing>): void {
    if (lookup !== undefined && !lookup.isBuiltFrom(allThings)) {
      throw new Error("The lookup must be built from the set passed as allThings.");
    }
  }

  find(groupId: string, thingId: string): Thing | undefined {
    return this.#byGroupAndId.get(lookupKey(groupId, thingId));
  }

  /** The Thing that [dependency] requires, or undefined when it is missing. */
  requiredBy(dependency: Dependency): Thing | undefined {
    return this.find(dependency.groupId, dependency.thingId);
  }
}

/** The fields of a Thing, with the field names of the original. */
export interface ThingFields {
  readonly id: string | null;
  readonly creationId: string;
  /** The group of the Thing. In Eva, the folder that holds it. */
  readonly groupId: string;
  readonly name: string | null;
  readonly description: string | null;
  readonly completionDates: readonly ZonedDate[];
  readonly deletionDate: ZonedDate | null;
  readonly startDate: ZonedDate | null;
  /** The deadline or the end date, by the frequency. Read [Thing.deadline] and [Thing.endDate]. */
  readonly finishDate: ZonedDate | null;
  readonly weeklySchedule: WeeklySchedule | null;
  readonly importance: number;
  /** The ids of the Needs of the Thing. Each id once. */
  readonly needs: readonly string[];
  readonly lastRejection: ZonedDate | null;
  readonly durationMin: Duration;
  readonly durationMax: Duration;
  /** How many times the Thing is done in each [repetitionsUnit]. */
  readonly repetitions: number;
  readonly repetitionsUnit: TimePeriod;
  /** How many [waitUnit] must pass after a completion before the Thing comes back. */
  readonly wait: number;
  readonly waitUnit: TimePeriod;
  /** The Things to finish before this one. Each dependency once. */
  readonly dependencies: readonly Dependency[];
  readonly lastUpdateOfDependants: ZonedDate | null;
  readonly updateDate: ZonedDate | null;
}

const thingDefaults: Omit<ThingFields, "groupId"> = {
  id: null,
  creationId: "",
  name: null,
  description: null,
  completionDates: [],
  deletionDate: null,
  startDate: null,
  finishDate: null,
  weeklySchedule: null,
  importance: 2 / 3,
  needs: [],
  lastRejection: null,
  durationMin: 0,
  durationMax: duration({ minutes: 5 }),
  repetitions: 1,
  repetitionsUnit: "total",
  wait: 0,
  waitUnit: "day",
  dependencies: [],
  lastUpdateOfDependants: null,
  updateDate: null,
};

/** The fields of a new Thing: [groupId], and any other field. The rest take the defaults of the original. */
export type ThingInput = Partial<ThingFields> & { readonly groupId: string };

/** Dart's `id!`: the original throws when the id is missing. */
export function requireId(thing: { readonly id: string | null }): string {
  if (thing.id === null) throw new Error("Null check operator used on a null value: the Thing has no id.");
  return thing.id;
}

let nanThings = 0;
const nanKeys = new WeakMap<Thing, number>();

/**
 * The numbers of a key as Dart compares them. JSON writes every non-finite number as null, so they get a text. A
 * Thing with NaN equals only itself in Dart, because NaN equals nothing: it gets a key of its own.
 */
function keyNumbers(thing: Thing): (key: string, value: unknown) => unknown {
  return (_key, value) => {
    if (typeof value !== "number" || Number.isFinite(value)) return value;
    if (!Number.isNaN(value)) return String(value);
    let id = nanKeys.get(thing);
    if (id === undefined) {
      id = nanThings++;
      nanKeys.set(thing, id);
    }
    return `NaN#${String(id)}`;
  };
}

const dateKey = (date: ZonedDate | null): string | null =>
  date === null ? null : `${String(date.microsecondsSinceEpoch)}@${date.zone}`;

/** A Thing, with the decision logic of the original. Each method takes "now" and every other input. */
export class Thing implements ThingFields {
  readonly id: string | null;
  readonly creationId: string;
  readonly groupId: string;
  readonly name: string | null;
  readonly description: string | null;
  readonly completionDates: readonly ZonedDate[];
  readonly deletionDate: ZonedDate | null;
  readonly startDate: ZonedDate | null;
  readonly finishDate: ZonedDate | null;
  readonly weeklySchedule: WeeklySchedule | null;
  readonly importance: number;
  readonly needs: readonly string[];
  readonly lastRejection: ZonedDate | null;
  readonly durationMin: Duration;
  readonly durationMax: Duration;
  readonly repetitions: number;
  readonly repetitionsUnit: TimePeriod;
  readonly wait: number;
  readonly waitUnit: TimePeriod;
  readonly dependencies: readonly Dependency[];
  readonly lastUpdateOfDependants: ZonedDate | null;
  readonly updateDate: ZonedDate | null;
  #key: string | undefined;

  constructor(fields: ThingInput) {
    const all = { ...thingDefaults, ...fields };
    this.id = all.id;
    this.creationId = all.creationId;
    this.groupId = all.groupId;
    this.name = all.name;
    this.description = all.description;
    this.completionDates = all.completionDates;
    this.deletionDate = all.deletionDate;
    this.startDate = all.startDate;
    this.finishDate = all.finishDate;
    this.weeklySchedule = all.weeklySchedule;
    this.importance = all.importance;
    this.needs = [...new Set(all.needs)];
    this.lastRejection = all.lastRejection;
    this.durationMin = all.durationMin;
    this.durationMax = all.durationMax;
    this.repetitions = all.repetitions;
    this.repetitionsUnit = all.repetitionsUnit;
    this.wait = all.wait;
    this.waitUnit = all.waitUnit;
    this.dependencies = uniqueDependencies(all.dependencies);
    this.lastUpdateOfDependants = all.lastUpdateOfDependants;
    this.updateDate = all.updateDate;
  }

  /** This Thing with [changes]. A field set to null becomes null; a field left out keeps its value. */
  copyWith(changes: Partial<ThingFields>): Thing {
    const fields: Record<string, unknown> = { ...this.#fields() };
    for (const [name, value] of Object.entries(changes)) fields[name] = value;
    return new Thing(fields as unknown as ThingInput);
  }

  #fields(): ThingFields {
    return {
      id: this.id,
      creationId: this.creationId,
      groupId: this.groupId,
      name: this.name,
      description: this.description,
      completionDates: this.completionDates,
      deletionDate: this.deletionDate,
      startDate: this.startDate,
      finishDate: this.finishDate,
      weeklySchedule: this.weeklySchedule,
      importance: this.importance,
      needs: this.needs,
      lastRejection: this.lastRejection,
      durationMin: this.durationMin,
      durationMax: this.durationMax,
      repetitions: this.repetitions,
      repetitionsUnit: this.repetitionsUnit,
      wait: this.wait,
      waitUnit: this.waitUnit,
      dependencies: this.dependencies,
      lastUpdateOfDependants: this.lastUpdateOfDependants,
      updateDate: this.updateDate,
    };
  }

  /**
   * The value of this Thing, for Dart's value equality: two Things with equal fields are the same item of a set.
   * Needs and dependencies are sets, so their order does not count. Completion dates are a list, so it does.
   */
  get key(): string {
    this.#key ??= JSON.stringify(
      [
        this.id,
        this.creationId,
        this.groupId,
        this.name,
        this.description,
        this.completionDates.map(dateKey),
        dateKey(this.deletionDate),
        dateKey(this.startDate),
        dateKey(this.finishDate),
        this.weeklySchedule === null
          ? null
          : this.weeklySchedule.list === null
            ? [null]
            : this.weeklySchedule.list.map((entry) => [
                entry.id,
                entry.timeFrame.start.toStringFormatted,
                entry.timeFrame.end.toStringFormatted,
                entry.monday,
                entry.tuesday,
                entry.wednesday,
                entry.thursday,
                entry.friday,
                entry.saturday,
                entry.sunday,
              ]),
        this.importance,
        [...this.needs].sort(),
        dateKey(this.lastRejection),
        this.durationMin,
        this.durationMax,
        this.repetitions,
        this.repetitionsUnit,
        this.wait,
        this.waitUnit,
        this.dependencies.map((dependency) => dependency.key).sort(),
        dateKey(this.lastUpdateOfDependants),
        dateKey(this.updateDate),
      ],
      keyNumbers(this),
    );
    return this.#key;
  }

  asRef(): ThingRef {
    return { thingId: requireId(this), groupId: this.groupId };
  }

  /** This Thing with every date changed by [convert]. A client moves the dates into the person's zone with it. */
  withDates(convert: (date: ZonedDate) => ZonedDate): Thing {
    const converted = (date: ZonedDate | null): ZonedDate | null => (date === null ? null : convert(date));
    return this.copyWith({
      completionDates: this.completionDates.map(convert),
      deletionDate: converted(this.deletionDate),
      startDate: converted(this.startDate),
      finishDate: converted(this.finishDate),
      lastRejection: converted(this.lastRejection),
      lastUpdateOfDependants: converted(this.lastUpdateOfDependants),
      updateDate: converted(this.updateDate),
    });
  }

  /**
   * The Things that this Thing depends on, found by group and id, each with its dependency. Pass one [lookup]
   * built from [allThings] when you check many Things. With a lookup, only the lookup is read.
   */
  dependenciesThings(allThings: Iterable<Thing>, lookup?: ThingLookup): [Dependency, Thing][] {
    ThingLookup.check(lookup, allThings);
    if (this.dependencies.length === 0) return [];
    const thingLookup = lookup ?? new ThingLookup(allThings);
    const found: [Dependency, Thing][] = [];
    for (const dependency of this.dependencies) {
      const thing = thingLookup.requiredBy(dependency);
      if (thing !== undefined) found.push([dependency, thing]);
    }
    if (found.length !== this.dependencies.length) {
      const foundKeys = new Set(found.map(([dependency]) => dependency.key));
      const missing = this.dependencies.filter((dependency) => !foundKeys.has(dependency.key));
      warning(
        `Some dependencies were not found in the ThingRepository. Maybe the user has lost access or have been deleted.\nMissing dependencies (${String(missing.length)}): [${missing.map((dependency) => `${dependency.groupId}/${dependency.thingId}`).join(", ")}]`,
      );
    }
    return found;
  }

  /**
   * The Things that depend on this Thing, each with its dependency, which names its dependant. Null when this
   * Thing has no id or [allThings] is empty. It walks every Thing: use it with care.
   */
  dependantsOfThing(allThings: Iterable<Thing>): [Dependency, Thing][] | null {
    const things = [...allThings];
    if (things.length === 0) return null;
    const thisId = this.id;
    if (thisId === null) return null;
    const found = new Map<string, [Dependency, Thing]>();
    for (const thing of things) {
      for (const dependency of thing.dependencies) {
        if (dependency.thingId === thisId && dependency.groupId === this.groupId) {
          const unique = dependency.copyWith({ dependantThingId: thing.id });
          const existing = found.get(unique.key);
          // A Dart map keeps the first key and its place, and takes the new value.
          found.set(unique.key, [existing?.[0] ?? unique, thing]);
        }
      }
    }
    return [...found.values()];
  }

  /** Whether this Thing depends on itself through other Things. It follows the group and the id of each dependency. */
  hasCircularDependencies(allThings: Iterable<Thing>): boolean {
    const thingLookup = new ThingLookup(allThings);
    const depthFirstSearch = (current: Thing, targetId: string, visited: Set<string>): boolean => {
      if (current.id === targetId && current.groupId === this.groupId) return true;
      if (current.id === null) return false;
      const key = lookupKey(current.groupId, current.id);
      if (visited.has(key)) return false;
      visited.add(key);
      for (const dependency of current.dependencies) {
        const next = thingLookup.requiredBy(dependency);
        if (next !== undefined && depthFirstSearch(next, targetId, visited)) return true;
      }
      return false;
    };
    for (const dependency of this.dependencies) {
      const next = thingLookup.requiredBy(dependency);
      if (next !== undefined && depthFirstSearch(next, requireId(this), new Set())) return true;
    }
    return false;
  }

  /** The dependencies that ask a Thing to be fully finished when it can never be: it repeats forever. */
  getDependenciesThatAreRequiredToBeFullyFinishedButCannotBeFullyFinished(
    allThings: Iterable<Thing>,
  ): [Dependency, Thing][] {
    return this.dependenciesThings(allThings).filter(
      ([dependency, thing]) => dependency.completionCriteria === "fullyFinished" && thing.isInfinite,
    );
  }

  hasDependenciesThatAreRequiredToBeFullyFinishedButCannotBeFullyFinished(allThings: Iterable<Thing>): boolean {
    return this.getDependenciesThatAreRequiredToBeFullyFinishedButCannotBeFullyFinished(allThings).length > 0;
  }

  /** The dependants that this Thing blocks for ever: they ask it to be fully finished, and it repeats forever. */
  getDependantsBlockedBecauseRequireThisThingToBeFullyFinished(allThings: Iterable<Thing>): [Dependency, Thing][] {
    if (!this.isInfinite) return [];
    return (this.dependantsOfThing(allThings) ?? []).filter(
      ([dependency]) => dependency.completionCriteria === "fullyFinished",
    );
  }

  hasDependantsBlockedBecauseRequireThisThingToBeFullyFinished(allThings: Iterable<Thing>): boolean {
    return this.getDependantsBlockedBecauseRequireThisThingToBeFullyFinished(allThings).length > 0;
  }

  isThereEnoughTime(remainingAvailableDuration: Duration | null): boolean {
    if (remainingAvailableDuration === null || inSeconds(remainingAvailableDuration) < 1) return true;
    return inSeconds(this.durationMin) < inSeconds(remainingAvailableDuration);
  }

  hasUnfinishedDependency(date: ZonedDate, allThings: Iterable<Thing>, lookup?: ThingLookup): boolean {
    return this.dependenciesThings(allThings, lookup).some(
      ([dependency, thing]) => !dependency.isCompleted(thing, date),
    );
  }

  /** Rejected in the 15 minutes before [date]. */
  hasBeenRejectedRecently(date: ZonedDate): boolean {
    if (this.lastRejection === null) return false;
    if (this.lastRejection.isAfter(date)) return false;
    return this.lastRejection.isAfter(date.subtract(duration({ minutes: 15 })));
  }

  hasBeenCompletedAllTheTimesItShouldHaveBeenCompletedInTheTimeFrameOfTheGivenDate(date: ZonedDate): boolean {
    let completions: readonly ZonedDate[] = [];
    switch (this.repetitionsUnit) {
      case "total":
        completions = this.completionDates;
        break;
      case "minute":
        completions = this.completionDates.filter(
          (completion) =>
            completion.isSameDay(date) && completion.hour === date.hour && completion.minute === date.minute,
        );
        break;
      case "hour":
        completions = this.completionDates.filter(
          (completion) => completion.isSameDay(date) && completion.hour === date.hour,
        );
        break;
      case "day":
        completions = this.completionDates.filter((completion) => completion.isSameDay(date));
        break;
      case "week":
        completions = this.completionDates.filter((completion) => completion.isSameWeek(date));
        break;
      case "month":
        completions = this.completionDates.filter((completion) => completion.isSameMonth(date));
        break;
      case "year":
        completions = this.completionDates.filter((completion) => completion.isSameYear(date));
        break;
      case "anyTime":
        break;
    }
    return this.repetitionsUnit !== "anyTime" && completions.length >= this.repetitions;
  }

  nextExecutionDateAfterWaitPeriod(date: ZonedDate): ZonedDate {
    const lastCompletion = date;
    // Hours and minutes are elapsed time, so a plain span is right also across a daylight-saving change.
    if (this.waitUnit === "hour") return lastCompletion.add(duration({ hours: this.wait }));
    if (this.waitUnit === "minute") return lastCompletion.add(duration({ minutes: this.wait }));
    // Days and longer units mean "the same time of day, N calendar days later".
    const calendarDayAfter = (days: number): { year: number; month: number } =>
      calendarFields(civilMicroseconds(lastCompletion.year, lastCompletion.month, lastCompletion.day + days));
    let days = 0;
    if (this.waitUnit === "day") {
      days += this.wait;
    } else if (this.waitUnit === "week") {
      days += 7 * this.wait;
    } else if (this.waitUnit === "month") {
      for (let i = 0; i < this.wait; i++) {
        const day = calendarDayAfter(days);
        days += daysInMonth(day.year, day.month);
      }
    } else if (this.waitUnit === "year") {
      for (let i = 0; i < this.wait; i++) days += isLeapYear(calendarDayAfter(days).year) ? 366 : 365;
    }
    return lastCompletion.atSameZone(
      lastCompletion.year,
      lastCompletion.month,
      lastCompletion.day + days,
      lastCompletion.hour,
      lastCompletion.minute,
      lastCompletion.second,
      lastCompletion.millisecond,
      lastCompletion.microsecond,
    );
  }

  nextExecutionDate(date: ZonedDate): ZonedDate | null {
    const fullyCompleted =
      this.repetitionsUnit !== "total"
        ? (this.endDate?.isBefore(date) ?? false)
        : this.repetitions <= this.completionDates.length;
    if (fullyCompleted) return null;

    const completedTimeFrame =
      this.hasBeenCompletedAllTheTimesItShouldHaveBeenCompletedInTheTimeFrameOfTheGivenDate(date);
    const last = this.lastCompletionDate;
    let expectedNext = last !== null ? this.nextExecutionDateAfterWaitPeriod(last) : date;

    if (completedTimeFrame) {
      const from = last ?? date;
      let next: ZonedDate | null = null;
      switch (this.repetitionsUnit) {
        case "minute":
          next = from.add(duration({ minutes: 1 })).copyWithSameZone({ second: 0, millisecond: 0, microsecond: 0 });
          break;
        case "hour":
          next = from
            .add(duration({ hours: 1 }))
            .copyWithSameZone({ minute: 0, second: 0, millisecond: 0, microsecond: 0 });
          break;
        case "day":
          // Calendar days, not 24-hour steps: a day of a daylight-saving change has 23 or 25 hours.
          next = from.atSameZone(from.year, from.month, from.day + 1);
          break;
        case "week":
          next = from.atSameZone(from.year, from.month, from.day + 8 - from.weekday);
          break;
        case "month":
          next = from.atSameZone(from.year, from.month + 1);
          break;
        case "year":
          next = from.atSameZone(from.year + 1);
          break;
        case "total":
        case "anyTime":
          break;
      }
      if (next !== null && expectedNext.isBefore(next)) expectedNext = next;
    }

    if (this.startDate !== null && expectedNext.isBefore(this.startDate)) expectedNext = this.startDate;

    return this.weeklySchedule?.getNextDateIncluded(expectedNext) ?? expectedNext;
  }

  get nameFormatted(): string {
    return (
      formatDisplayName(this.name, this.description, 50) ??
      (this.id === null ? `CreationID: ${this.creationId}` : `ID: ${this.id}`)
    );
  }

  get lastCompletionDate(): ZonedDate | null {
    if (this.completionDates.length === 0) return null;
    const sorted = [...this.completionDates];
    dartSort(sorted, (a, b) => a.compareTo(b));
    return sorted[sorted.length - 1] ?? null;
  }

  get deadline(): ZonedDate | null {
    return this.repetitionsUnit === "total" ? this.finishDate : null;
  }

  get endDate(): ZonedDate | null {
    return this.repetitionsUnit !== "total" ? this.finishDate : null;
  }

  get frequency(): FrequencyData {
    return new FrequencyData(this.repetitions, this.repetitionsUnit, this.wait, this.waitUnit, this.finishDate);
  }

  /** Expected to be done more than once. */
  get isRecurrent(): boolean {
    return this.frequency.isRecurrent;
  }

  /** Repeats over calendar time. */
  get isInfinite(): boolean {
    return this.frequency.isInfinite;
  }

  /** The expected duration: two thirds of the way from the minimum to the maximum, in whole seconds. */
  get expectedDuration(): Duration {
    const seconds = dartRound(
      inSeconds(this.durationMin) + (inSeconds(this.durationMax) - inSeconds(this.durationMin)) * 0.67,
    );
    return duration({ seconds });
  }

  /** The minutes from the deadline to [date]: negative before the deadline. Null with no deadline. */
  urgency(date: ZonedDate): number | null {
    if (this.deadline === null) return null;
    return inMinutes(date.difference(this.deadline));
  }

  /** The importance, lowered when the person avoids the group of the Thing. */
  importanceComputed(
    avoidedGroups: readonly string[] | null,
    avoidanceType: GroupAvoidanceType = "deprioritize",
  ): number {
    const avoided = avoidedGroups?.includes(this.groupId) === true;
    if (!avoided) return this.importance;
    switch (avoidanceType) {
      case "deprioritize":
        return this.importance * 0.9;
      case "avoid":
        return this.importance * 0.01;
      case "completelyAvoid":
        // These Things are filtered out before scoring. This value is a safe fallback.
        return 0;
    }
  }

  compareForSorting(other: Thing, date: ZonedDate): number {
    const flag = (value: boolean): number => (value ? -1 : 1);
    const finishState = compareInts(flag(other.fullyFinished(date)), flag(this.fullyFinished(date)));
    if (finishState !== 0) return finishState;
    const temporalState = compareInts(flag(other.temporallyFinished(date)), flag(this.temporallyFinished(date)));
    if (temporalState !== 0) return temporalState;
    const lastCompletion = (other.completionDates.at(-1) ?? date).compareTo(this.completionDates.at(-1) ?? date);
    if (lastCompletion !== 0) return lastCompletion;
    const importance = compareDoubles(other.importance, this.importance);
    if (importance !== 0) return importance;
    const deadline = compareInts(other.urgency(date) ?? 1, this.urgency(date) ?? 1);
    if (deadline !== 0) return deadline;
    const expected = compareInts(other.expectedDuration, this.expectedDuration);
    if (expected !== 0) return expected;
    const name = compareStrings(this.nameFormatted, other.nameFormatted);
    if (name !== 0) return name;
    return compareStrings(requireId(this), requireId(other));
  }

  /** Why this Thing cannot be saved, or null when it is valid. */
  invalidReason(allThings: Iterable<Thing>): ThingInvalidReason | null {
    if (trimToNull(this.name) === null && trimToNull(this.description) === null) return "nameOrDescriptionRequired";
    if (this.hasDependenciesThatAreRequiredToBeFullyFinishedButCannotBeFullyFinished(allThings))
      return "incompatibleDependencies";
    if (this.hasCircularDependencies(allThings)) return "circularDependencies";
    return null;
  }

  /** Why this Thing cannot be done at [date], or null. The checks run in a fixed order and the first match wins. */
  blockReason(
    date: ZonedDate,
    endAvailableTime: ZonedDate,
    allThings: Iterable<Thing>,
    lookup?: ThingLookup,
  ): ThingBlockReason | null {
    if (this.startDate?.isAfter(date) === true) return "startDate";
    if (this.deletionDate?.isBefore(date) === true) return "deletion";
    if (this.weeklySchedule !== null && !this.weeklySchedule.isDateIncluded(date)) return "schedule";
    if (!this.isThereEnoughTime(endAvailableTime.difference(date))) return "time";
    if (this.nextExecutionDate(date)?.isAfter(date) ?? false) return "nextExecution";
    if (this.fullyFinished(date)) return "completion";
    if (this.hasBeenRejectedRecently(date)) return "recentRejection";
    if (this.hasUnfinishedDependency(date, allThings, lookup)) return "dependency";
    return null;
  }

  blocked(date: ZonedDate, endAvailableTime: ZonedDate, allThings: Iterable<Thing>, lookup?: ThingLookup): boolean {
    return this.blockReason(date, endAvailableTime, allThings, lookup) !== null;
  }

  /**
   * Impossible now: a Need of the Thing is unmet. [unmetNeeds] maps each group id to its unmet Need ids. A Need
   * that [validNeedIds] does not hold (a ghost Need) is ignored.
   */
  impossibleToDo(
    unmetNeeds?: ReadonlyMap<string, readonly string[]> | null,
    validNeedIds?: readonly string[] | null,
  ): boolean {
    if (unmetNeeds === undefined || unmetNeeds === null || this.needs.length === 0) return false;
    const groupUnmetNeeds = unmetNeeds.get(this.groupId);
    if (groupUnmetNeeds === undefined || groupUnmetNeeds.length === 0) return false;
    for (const needId of this.needs) {
      if (validNeedIds !== undefined && validNeedIds !== null && !validNeedIds.includes(needId)) continue;
      if (groupUnmetNeeds.includes(needId)) return true;
    }
    return false;
  }

  /** Can be done now. */
  readyToDo(options: {
    readonly date: ZonedDate;
    readonly endAvailableTime: ZonedDate;
    readonly allThings: Iterable<Thing>;
    readonly lookup?: ThingLookup | undefined;
    readonly unmetNeeds?: ReadonlyMap<string, readonly string[]> | null | undefined;
    readonly validNeedIds?: readonly string[] | null | undefined;
  }): boolean {
    return (
      !this.blocked(options.date, options.endAvailableTime, options.allThings, options.lookup) &&
      !this.impossibleToDo(options.unmetNeeds, options.validNeedIds)
    );
  }

  /** Nothing completed before [date]. */
  notStarted(date: ZonedDate): boolean {
    return !this.completionDates.some((completion) => completion.isBefore(date));
  }

  /** Started, and not finished for now or for ever. */
  ongoing(date: ZonedDate): boolean {
    return !this.notStarted(date) && !this.temporallyOrFullyFinished(date);
  }

  /** Done for now: all the work that could be done until [date] is done, but the Thing comes back. */
  temporallyFinished(date: ZonedDate): boolean {
    if (this.completionDates.length === 0) return false;
    if (this.startDate?.isAfter(date) === true) return false;
    const nextExecution = this.nextExecutionDate(date);
    if (nextExecution?.isAfter(date) === true) {
      const last = this.lastCompletionDate;
      if (last?.isBefore(nextExecution) === true) {
        return (
          this.nextExecutionDateAfterWaitPeriod(date).isAfter(date) ||
          this.hasBeenCompletedAllTheTimesItShouldHaveBeenCompletedInTheTimeFrameOfTheGivenDate(last)
        );
      }
    }
    return false;
  }

  /** Done for ever. */
  fullyFinished(date: ZonedDate): boolean {
    if (this.startDate?.isAfter(date) === true) return false;
    return (
      this.deleted(date) ||
      this.endDate?.isBefore(date) === true ||
      (this.repetitionsUnit === "total" && this.completionDates.length >= this.repetitions)
    );
  }

  temporallyOrFullyFinished(date: ZonedDate): boolean {
    return this.temporallyFinished(date) || this.fullyFinished(date);
  }

  deleted(date: ZonedDate): boolean {
    return this.deletionDate?.isBefore(date) === true;
  }
}
