/**
 * The choice of the Thing to do next: `Prioritization` of the original. Every input is an argument.
 *
 * [validNeedIdsByGroup] maps each group id to the Need ids that the group defines. A Need of a Thing that its group
 * no longer defines (a ghost Need) never blocks the Thing. [unmetNeeds] maps each group id to its unmet Need ids.
 */
import { warningIf } from "./core-log.ts";
import { dartMax, dartRound, dartSort } from "./dart.ts";
import type { GroupAvoidanceType, ThingGroup } from "./models.ts";
import type { Thing } from "./thing.ts";
import { requireId, ThingLookup } from "./thing.ts";
import { ThingSet } from "./thing-set.ts";
import type { ThingsUser } from "./user.ts";
import { duration, inMinutes, ZonedDate, type Duration } from "./zoned-date.ts";

type NeedMap = ReadonlyMap<string, readonly string[]>;

interface Settings {
  readonly avoidedGroups: readonly string[];
  readonly groupAvoidanceType: GroupAvoidanceType;
  readonly unmetNeeds?: NeedMap | null | undefined;
  readonly minimumImportance: number;
  readonly validNeedIdsByGroup: NeedMap;
}

/**
 * The best Thing to work on, or null. In order: the highest importance (a Thing inherits the importance of the
 * Things that wait for it), then the closest deadline, then the longest duration (the shortest with
 * [preferShortDuration]), then the oldest rejection.
 */
export function getBest(
  options: Settings & {
    readonly allThings: ThingSet;
    readonly lookup?: ThingLookup | undefined;
    readonly avoidSelecting?: ThingSet | undefined;
    readonly date: ZonedDate;
    readonly availableTime: Duration;
    readonly preferShortDuration?: boolean | undefined;
  },
): Thing | null {
  const { allThings, date, avoidedGroups, groupAvoidanceType } = options;
  const avoidSelecting = options.avoidSelecting ?? new ThingSet();
  // One lookup for the whole call: each Thing with a dependency would build its own.
  const thingLookup = options.lookup ?? new ThingLookup(allThings);

  // The importance of each Thing, raised to that of the Things that wait for it.
  const importanceMap = new Map<string, number>();
  for (const thing of allThings) {
    importanceMap.set(thing.key, thing.importanceComputed(avoidedGroups, groupAvoidanceType));
    for (const [dependency, requiredThing] of thing.dependenciesThings(allThings, thingLookup)) {
      if (!dependency.isCompleted(requiredThing, date)) {
        const importance = thing.importanceComputed(avoidedGroups, groupAvoidanceType);
        const current = importanceMap.get(requiredThing.key);
        if (current === undefined || current < importance) importanceMap.set(requiredThing.key, importance);
      }
    }
  }

  let filtered = [
    ...getThingsToDo({
      ...options,
      endAvailableTime: date.add(options.availableTime),
      thingsToFilter: allThings,
      includeOnlyThoseThatCanBeDoneAtGivenDate: true,
      lookup: thingLookup,
    }),
  ].filter((thing) => !avoidSelecting.has(thing));
  if (filtered.length === 0) return null;

  const importanceOf = new Map<string, number>(
    filtered.map((thing) => [
      thing.key,
      importanceMap.get(thing.key) ?? thing.importanceComputed(avoidedGroups, groupAvoidanceType),
    ]),
  );
  const importances = [...importanceOf.values()];
  const maxImportance = importances.slice(1).reduce(dartMax, importances[0] ?? 0);
  filtered = filtered.filter((thing) => importanceOf.get(thing.key) === maxImportance);
  if (filtered.length === 1) return filtered[0] ?? null;

  let urgentThings = new ThingSet();
  let maxUrgency: number | null = null;
  for (const thing of filtered) {
    const urgency = thing.urgency(date);
    if (urgency === null) continue;
    if (maxUrgency === null || urgency > maxUrgency) {
      maxUrgency = urgency;
      urgentThings = new ThingSet([thing]);
    } else if (maxUrgency === urgency) {
      urgentThings.add(thing);
    }
  }
  if (urgentThings.size === 1) return [...urgentThings][0] ?? null;

  // The duration: longer first, or shorter first to build momentum at the start of a session.
  const toSortByDuration = urgentThings.size === 0 ? filtered : [...urgentThings];
  let selectedByDuration = new ThingSet();
  let targetDuration: number | null = null;
  const preferShort = options.preferShortDuration ?? false;
  for (const thing of toSortByDuration) {
    const seconds = thing.expectedDuration / 1_000_000;
    if (targetDuration === null || (preferShort ? seconds < targetDuration : seconds > targetDuration)) {
      targetDuration = seconds;
      selectedByDuration = new ThingSet([thing]);
    } else if (targetDuration === seconds) {
      selectedByDuration.add(thing);
    }
  }
  if (selectedByDuration.size === 1) return [...selectedByDuration][0] ?? null;

  // The rejection: the one rejected longest ago first.
  const remaining = [...selectedByDuration];
  const epoch = ZonedDate.fromMicroseconds(0, "UTC");
  dartSort(remaining, (a, b) => {
    let sortingValue = 0;
    let sortingElements = 0;
    sortingValue += (a.lastRejection ?? epoch).compareTo(b.lastRejection ?? epoch);
    sortingElements++;
    return dartRound(sortingValue / sortingElements);
  });
  return remaining[0] ?? null;
}

/**
 * The Things in the order that the person is expected to do them in the session. It simulates each completion
 * inside [thingsToSchedule], so the set changes during the call, as in the original.
 */
export function getSchedule(
  options: Settings & {
    readonly thingsToSchedule: ThingSet;
    readonly start: ZonedDate;
    readonly endOfAvailableTime: ZonedDate;
  },
): Thing[] {
  const { thingsToSchedule, endOfAvailableTime } = options;
  const unaltered = new Map<string, Thing>([...thingsToSchedule].map((thing) => [requireId(thing), thing]));
  warningIf(
    new Set([...thingsToSchedule].map((thing) => thing.id)).size !== thingsToSchedule.size,
    "Duplicated elements in thingsToSchedule.",
  );

  let remainingTime = endOfAvailableTime.difference(options.start);
  const cannotBeDoneNext = new ThingSet();
  const scheduled: Thing[] = [];
  let thingStart = options.start;
  let iterations = 0;
  const maxIterations = 25;

  while (inMinutes(remainingTime) > 0 && iterations <= maxIterations) {
    iterations++;
    const best = getBest({
      ...options,
      allThings: thingsToSchedule,
      avoidSelecting: cannotBeDoneNext,
      availableTime: remainingTime,
      date: thingStart,
    });
    if (best === null) {
      const newlyAvailableAt = nextAvailabilityDate(thingsToSchedule, thingStart);
      if (newlyAvailableAt === null) break;
      thingStart = newlyAvailableAt.add(duration({ minutes: 1 }));
      remainingTime = endOfAvailableTime.difference(thingStart);
    } else {
      const ready = best.readyToDo({
        date: thingStart,
        endAvailableTime: endOfAvailableTime,
        allThings: thingsToSchedule,
        unmetNeeds: options.unmetNeeds,
        validNeedIds: options.validNeedIdsByGroup.get(best.groupId),
      });
      if (!ready) {
        cannotBeDoneNext.add(best);
      } else if (best.isThereEnoughTime(remainingTime)) {
        scheduled.push(best);
        remainingTime -= best.expectedDuration;
        thingsToSchedule.remove(best);
        const nextCompletion = thingStart.add(best.expectedDuration);
        thingsToSchedule.add(best.copyWith({ completionDates: [...best.completionDates, nextCompletion] }));
        for (const thing of [...cannotBeDoneNext]) cannotBeDoneNext.remove(thing);
        thingStart = thingStart.add(best.expectedDuration);
      }
    }
  }
  warningIf(
    iterations >= maxIterations,
    `Exited schedule loop after ${String(iterations)} iterations to avoid infinite loop. Something did probably go wrong.`,
  );
  return scheduled.map((thing) => unaltered.get(requireId(thing)) ?? thing);
}

/** The Need ids of each group, by group id. A group with no id is left out. */
export function validNeedIdsByGroup(groups: Iterable<ThingGroup>): Map<string, readonly string[]> {
  const result = new Map<string, readonly string[]>();
  for (const group of groups) if (group.id !== null) result.set(group.id, group.needIds);
  return result;
}

/**
 * The Thing that becomes the person's active Thing: [getBest] with every setting of [user], including the Needs
 * that the person marked as unmet.
 */
export function pickActiveThing(options: {
  readonly user: ThingsUser;
  readonly allThings: ThingSet;
  readonly lookup?: ThingLookup | undefined;
  readonly groups: Iterable<ThingGroup>;
  readonly date: ZonedDate;
  readonly availableTime: Duration;
  readonly avoidSelecting?: ThingSet | undefined;
  readonly preferShortDuration?: boolean | undefined;
}): Thing | null {
  const { user } = options;
  return getBest({
    allThings: options.allThings,
    lookup: options.lookup,
    avoidSelecting: options.avoidSelecting,
    date: options.date,
    availableTime: options.availableTime,
    avoidedGroups: user.avoidedGroups,
    groupAvoidanceType: user.groupAvoidanceType,
    unmetNeeds: user.unmetNeeds,
    minimumImportance: user.minimumImportanceRequired,
    validNeedIdsByGroup: validNeedIdsByGroup(options.groups),
    preferShortDuration: options.preferShortDuration,
  });
}

/** The Things that only an unmet Need holds back: [pickActiveThing] would consider them if every Need were met. */
export function heldBackByUnmetNeeds(options: {
  readonly user: ThingsUser;
  readonly allThings: ThingSet;
  readonly lookup?: ThingLookup | undefined;
  readonly groups: Iterable<ThingGroup>;
  readonly date: ZonedDate;
  readonly availableTime: Duration;
  readonly avoidSelecting?: ThingSet | undefined;
}): ThingSet {
  const { user, allThings, date } = options;
  // Both lists read the same set, so one lookup serves both.
  const thingLookup = options.lookup ?? new ThingLookup(allThings);
  const validNeeds = validNeedIdsByGroup(options.groups);
  const candidates = (unmetNeeds: NeedMap | null): ThingSet =>
    getThingsToDo({
      allThings,
      lookup: thingLookup,
      thingsToFilter: allThings.difference(options.avoidSelecting ?? new ThingSet()),
      date,
      endAvailableTime: date.add(options.availableTime),
      unmetNeeds,
      includeOnlyThoseThatCanBeDoneAtGivenDate: true,
      minimumImportance: user.minimumImportanceRequired,
      avoidedGroups: user.avoidedGroups,
      groupAvoidanceType: user.groupAvoidanceType,
      validNeedIdsByGroup: validNeeds,
    });
  return candidates(null).difference(candidates(user.unmetNeeds));
}

/**
 * The Things of [thingsToFilter] that need work: not finished, with enough importance, and not in a group that the
 * person avoids completely. With [includeOnlyThoseThatCanBeDoneAtGivenDate], also only those that can be done now.
 */
export function getThingsToDo(
  options: Settings & {
    readonly allThings: ThingSet;
    readonly lookup?: ThingLookup | undefined;
    readonly thingsToFilter: ThingSet;
    readonly date: ZonedDate;
    readonly endAvailableTime: ZonedDate;
    readonly includeOnlyThoseThatCanBeDoneAtGivenDate?: boolean | undefined;
  },
): ThingSet {
  ThingLookup.check(options.lookup, options.allThings);
  const onlyNow = options.includeOnlyThoseThatCanBeDoneAtGivenDate ?? false;
  const thingLookup = onlyNow ? (options.lookup ?? new ThingLookup(options.allThings)) : undefined;
  return options.thingsToFilter.filter((thing) => {
    if (thing.importance < options.minimumImportance) return false;
    if (options.groupAvoidanceType === "completelyAvoid" && options.avoidedGroups.includes(thing.groupId)) return false;
    if (
      onlyNow &&
      !thing.readyToDo({
        date: options.date,
        endAvailableTime: options.endAvailableTime,
        allThings: options.allThings,
        lookup: thingLookup,
        unmetNeeds: options.unmetNeeds,
        validNeedIds: options.validNeedIdsByGroup.get(thing.groupId),
      })
    ) {
      return false;
    }
    return !thing.temporallyOrFullyFinished(options.date);
  });
}

/**
 * The earliest next execution after [after] among [things], or null. It reads only repetitions and waits, not
 * other blocks such as a start date.
 */
export function nextAvailabilityDate(things: Iterable<Thing>, after: ZonedDate): ZonedDate | null {
  let earliest: ZonedDate | null = null;
  for (const thing of things) {
    const next = thing.nextExecutionDate(after);
    if (next !== null && (earliest === null || next.isBefore(earliest)) && next.isAfter(after)) earliest = next;
  }
  return earliest;
}

/**
 * Every doable Thing, from best to worst. For debugging only: it is slow. It removes each picked Thing from
 * [allThings], so the set changes during the call, as in the original.
 */
export function getSorted(
  options: Settings & {
    readonly allThings: ThingSet;
    readonly date: ZonedDate;
    readonly endAvailableTime: ZonedDate;
  },
): Thing[] {
  const sorted: Thing[] = [];
  while (options.allThings.size > 0) {
    const best = getBest({ ...options, availableTime: options.endAvailableTime.difference(options.date) });
    if (best === null) break;
    sorted.push(best);
    options.allThings.remove(best);
  }
  return sorted;
}
