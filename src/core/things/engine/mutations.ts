/**
 * What each change to a Thing or to the session writes: `ThingMutations` and `UserMutations` of the original.
 * Each function takes the current data and "now". A function that returns a map returns the stored fields of a
 * partial update, in the stored form (see `stored.ts`).
 */
import { dartSort } from "./dart.ts";
import type { FrequencyData } from "./models.ts";
import {
  NeedDefinition,
  type FinishedStatus,
  type GroupAvoidanceType,
  type ThingGroup,
  type ThingRef,
} from "./models.ts";
import type { WeeklySchedule } from "./schedule.ts";
import { dependencyToMap, thingToMap, userFieldsToMap, type StoredMap, type StoredValue } from "./stored.ts";
import { trimToNull } from "./text.ts";
import { Dependency, Thing, uniqueDependencies } from "./thing.ts";
import { ThingSet } from "./thing-set.ts";
import { ThingsUser } from "./user.ts";
import { duration, type Duration, type ZonedDate } from "./zoned-date.ts";

/** What the automatic clean-up must do with a Thing. */
export type ThingDeletionStage = "none" | "softDelete" | "hardDelete";

/** The Need ids of a moved Thing in its target group, and the Needs to add to that group. */
export interface NeedReconciliation {
  readonly needIds: readonly string[];
  readonly needsToAdd: readonly NeedDefinition[];
}

const pick = (all: StoredMap, keys: readonly string[]): StoredMap =>
  Object.fromEntries(keys.map((key) => [key, all[key] ?? null]));

const thingFields = (thing: Thing, keys: readonly string[]): StoredMap => pick(thingToMap(thing), keys);

/** The stored keys that the app's frequency change writes together (besides `updateDate`). */
export const frequencyKeys = ["repetitionsUnit", "waitUnit", "repetitions", "wait", "finishDate"] as const;

function deepEqual(a: StoredValue | undefined, b: StoredValue | undefined): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  if (
    typeof a === "object" &&
    typeof b === "object" &&
    a !== null &&
    b !== null &&
    !Array.isArray(a) &&
    !Array.isArray(b)
  ) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => key in b && deepEqual(a[key], b[key]));
  }
  return false;
}

/** A new Thing in the group [groupId], with no id yet. */
export function create(groupId: string, name: string | null, now: ZonedDate): Thing {
  return new Thing({ groupId, name: trimToNull(name), updateDate: now });
}

/** One more completion at [completionDate]. It writes nothing to the dependants: they read the state each time. */
export function complete(thing: Thing, completionDate: ZonedDate, now: ZonedDate): StoredMap {
  const completionDates = [...thing.completionDates, completionDate];
  dartSort(completionDates, (a, b) => a.compareTo(b));
  return thingFields(new Thing({ groupId: thing.groupId, completionDates, updateDate: now }), [
    "completionDates",
    "updateDate",
  ]);
}

/**
 * The fields that turn [thing] into [edited]: each stored field that changed, plus `updateDate`. Empty when nothing
 * changed. A new importance also clears the legacy `priority`. A change of one frequency field writes all five.
 */
export function edit(thing: Thing, edited: Thing, now: ZonedDate): StoredMap {
  const notStored = new Set(["id", "groupId", "updateDate"]);
  const before = thingToMap(thing);
  const after = thingToMap(edited);
  const fields: StoredMap = {};
  for (const key of Object.keys(after)) {
    if (!notStored.has(key) && !deepEqual(before[key], after[key])) fields[key] = after[key] ?? null;
  }
  if (Object.keys(fields).length === 0) return fields;
  if ("importance" in fields) fields["priority"] = null;
  if (frequencyKeys.some((key) => key in fields)) for (const key of frequencyKeys) fields[key] = after[key] ?? null;
  fields["updateDate"] = now.toStoredText();
  return fields;
}

/** The four frequency fields, the finish date and `updateDate`. */
export function frequencyChange(frequency: FrequencyData, now: ZonedDate): StoredMap {
  return thingFields(
    new Thing({
      groupId: "",
      repetitions: frequency.repetitions,
      repetitionsUnit: frequency.repetitionsUnit,
      wait: frequency.wait,
      waitUnit: frequency.waitUnit,
      finishDate: frequency.finishDate,
      updateDate: now,
    }),
    [...frequencyKeys, "updateDate"],
  );
}

/**
 * Whether the "too often" reason of a rejection, with [frequency], records a completion now: a person who says
 * that a Thing repeats did it recently.
 */
export function rejectionFrequencyMeansDone(frequency: FrequencyData | null): boolean {
  return frequency !== null && (frequency.isInfinite || frequency.repetitions > 1);
}

/** The start date, the weekly schedule and `updateDate`. */
export function scheduleChange(
  start: ZonedDate | null,
  weeklySchedule: WeeklySchedule | null,
  now: ZonedDate,
): StoredMap {
  return thingFields(new Thing({ groupId: "", startDate: start, weeklySchedule, updateDate: now }), [
    "startDate",
    "weeklySchedule",
    "updateDate",
  ]);
}

/** The importance, with the legacy `priority` cleared. */
export function importance(value: number, now: ZonedDate): StoredMap {
  const all = thingToMap(new Thing({ groupId: "", importance: value, updateDate: now }));
  return { priority: null, importance: all["importance"] ?? null, updateDate: all["updateDate"] ?? null };
}

export function durations(durationMin: Duration, durationMax: Duration, now: ZonedDate): StoredMap {
  return thingFields(new Thing({ groupId: "", durationMin, durationMax, updateDate: now }), [
    "durationMin",
    "durationMax",
    "updateDate",
  ]);
}

/** The completions without the first one equal to [completionDate]: the same moment in the same zone. */
export function removeCompletion(thing: Thing, completionDate: ZonedDate, now: ZonedDate): StoredMap {
  const completionDates = [...thing.completionDates];
  const index = completionDates.findIndex((date) => date.equals(completionDate));
  if (index >= 0) completionDates.splice(index, 1);
  return thingFields(new Thing({ groupId: thing.groupId, completionDates, updateDate: now }), [
    "completionDates",
    "updateDate",
  ]);
}

export function reject(now: ZonedDate): StoredMap {
  return thingFields(new Thing({ groupId: "", lastRejection: now, updateDate: now }), ["lastRejection", "updateDate"]);
}

/**
 * Deletes [thing] when it is not deleted, or restores it. [forceDeleted] true always deletes, false always
 * restores. A soft delete keeps the dependencies on the Thing, so a restore brings them back.
 */
export function softDeleteSwitch(thing: Thing, now: ZonedDate, forceDeleted?: boolean | null): StoredMap {
  const isBeingDeleted = forceDeleted ?? thing.deletionDate === null;
  return thingFields(
    new Thing({ groupId: thing.groupId, deletionDate: isBeingDeleted ? now : null, updateDate: now }),
    ["deletionDate", "updateDate"],
  );
}

/**
 * What the automatic clean-up does at [now]: a fully finished Thing is soft deleted some days after its last
 * completion, and a soft deleted Thing is erased some days after its deletion. The days are spans of 24 hours.
 */
export function deletionStage(
  thing: Thing,
  daysFromFinalizedUntilSoftDeleted: number,
  daysFromSoftDeletedToPermanentlyDeleted: number,
  now: ZonedDate,
): ThingDeletionStage {
  if (thing.deletionDate === null && thing.fullyFinished(now)) {
    const timeToSoftDelete = thing.lastCompletionDate?.add(duration({ days: daysFromFinalizedUntilSoftDeleted }));
    if (timeToSoftDelete?.isBefore(now) === true) return "softDelete";
  }
  if (thing.deletionDate !== null) {
    if (thing.deletionDate.add(duration({ days: daysFromSoftDeletedToPermanentlyDeleted })).isBefore(now))
      return "hardDelete";
  }
  return "none";
}

const pointsTo = (reference: ThingRef) => (dependency: Dependency) =>
  dependency.thingId === reference.thingId && dependency.groupId === reference.groupId;

/** The dependants of the Thing at [reference], each without its dependencies on it. Write them when it is erased. */
export function dependantsWithoutDependencyOn(reference: ThingRef, allThings: Iterable<Thing>): ThingSet {
  const matches = pointsTo(reference);
  return new ThingSet(
    [...allThings]
      .filter((dependant) => dependant.dependencies.some(matches))
      .map((dependant) =>
        dependant.copyWith({ dependencies: dependant.dependencies.filter((dependency) => !matches(dependency)) }),
      ),
  );
}

/**
 * The Needs of a Thing that moves from [sourceGroup] to [targetGroup], matched by name. A Need that the target
 * group does not have becomes a new Need, with an id from [newId]. A Need that the source group does not define
 * is dropped.
 */
export function reconcileNeeds(
  thingNeeds: readonly string[],
  sourceGroup: ThingGroup,
  targetGroup: ThingGroup,
  newId: () => string = () => crypto.randomUUID(),
): NeedReconciliation {
  const needIds: string[] = [];
  const needsToAdd: NeedDefinition[] = [];
  for (const needId of thingNeeds) {
    const sourceNeed = sourceGroup.getNeedById(needId);
    if (sourceNeed === undefined) continue;
    const targetNeed = targetGroup.getNeedByName(sourceNeed.name);
    if (targetNeed !== undefined) {
      if (!needIds.includes(targetNeed.id)) needIds.push(targetNeed.id);
    } else {
      const need = new NeedDefinition(sourceNeed.name, newId());
      needsToAdd.push(need);
      if (!needIds.includes(need.id)) needIds.push(need.id);
    }
  }
  return { needIds, needsToAdd };
}

/** The Things that depend on the Thing at [oldReference], pointed to [newReference], with a new `updateDate`. */
export function dependantsPointedTo(
  oldReference: ThingRef,
  newReference: ThingRef,
  allThings: Iterable<Thing>,
  now: ZonedDate,
): ThingSet {
  const matchesOld = pointsTo(oldReference);
  return new ThingSet(
    [...allThings]
      .filter(
        (other) =>
          !(other.id === oldReference.thingId && other.groupId === oldReference.groupId) &&
          !(other.id === newReference.thingId && other.groupId === newReference.groupId) &&
          other.dependencies.some(matchesOld),
      )
      .map((other) =>
        other.copyWith({
          updateDate: now,
          dependencies: other.dependencies.map((dependency) =>
            matchesOld(dependency)
              ? new Dependency(
                  newReference.thingId,
                  newReference.groupId,
                  dependency.completionCriteria,
                  dependency.dependantThingId,
                )
              : dependency,
          ),
        }),
      ),
  );
}

/**
 * The dependencies of [thing] with one more on [required]: by default it must only be temporarily finished. An
 * existing dependency on the same Thing stays as it is.
 */
export function withDependencyOn(
  thing: Thing,
  required: Thing,
  completionCriteria: FinishedStatus = "temporallyFinished",
): readonly Dependency[] {
  const present = thing.dependencies.some(
    (dependency) => dependency.thingId === required.id && dependency.groupId === required.groupId,
  );
  if (present) return thing.dependencies;
  return uniqueDependencies([...thing.dependencies, Dependency.ofThing(required, completionCriteria, thing.id)]);
}

/** The dependencies of [thing] with the criterion of each one on [reference] set to [completionCriteria]. */
export function withDependencyCriterion(
  thing: Thing,
  reference: ThingRef,
  completionCriteria: FinishedStatus,
): readonly Dependency[] {
  const matches = pointsTo(reference);
  return uniqueDependencies(
    thing.dependencies.map((dependency) =>
      matches(dependency) ? dependency.copyWith({ completionCriteria }) : dependency,
    ),
  );
}

/** The dependencies of [thing] without any on [reference]. */
export function withoutDependencyOn(thing: Thing, reference: ThingRef): readonly Dependency[] {
  const matches = pointsTo(reference);
  return thing.dependencies.filter((dependency) => !matches(dependency));
}

/** The whole dependency list and `updateDate`. */
export function dependenciesChange(dependencies: readonly Dependency[], now: ZonedDate): StoredMap {
  return { dependencies: uniqueDependencies(dependencies).map(dependencyToMap), updateDate: now.toStoredText() };
}

/** The whole Need id list and `updateDate`. */
export function needsChange(needs: readonly string[], now: ZonedDate): StoredMap {
  return thingFields(new Thing({ groupId: "", needs, updateDate: now }), ["needs", "updateDate"]);
}

// ---------------------------------------------------------------- The session

const userFields = (user: ThingsUser, keys: readonly string[]): StoredMap => pick(userFieldsToMap(user), keys);

/**
 * The fields that make [newThing] the active Thing, or clear it. A null [newThing] clears it. With
 * [removeActiveThingIfEqualsGivenThing], it also clears it when [newThing] already is the active Thing: the app
 * does this when the active Thing is completed, rejected or deleted.
 */
export function setActiveThing(
  user: ThingsUser,
  newThing: Thing | null,
  removeActiveThingIfEqualsGivenThing: boolean,
  now: ZonedDate,
): StoredMap {
  let activeThing: string | null = null;
  let activeThingGroup: string | null = null;
  if (newThing !== null && (user.activeThing !== newThing.id || !removeActiveThingIfEqualsGivenThing)) {
    activeThing = newThing.id;
    activeThingGroup = newThing.groupId;
  }
  return userFields(new ThingsUser({ activeThing, activeThingGroup, activeThingSetDate: now }), [
    "activeThing",
    "activeThingGroup",
    "activeThingSetDate",
  ]);
}

/** The new length of the session, which starts [now]. A zero length ends the session. */
export function sessionDuration(length: Duration, now: ZonedDate): StoredMap {
  return userFields(new ThingsUser({ sessionDuration: length, sessionStart: now }), [
    "sessionDuration",
    "sessionStart",
  ]);
}

export function avoidedGroups(groups: readonly string[]): StoredMap {
  return userFields(new ThingsUser({ avoidedGroups: groups }), ["avoidedGroups"]);
}

export function groupAvoidanceType(type: GroupAvoidanceType): StoredMap {
  return userFields(new ThingsUser({ groupAvoidanceType: type }), ["groupAvoidanceType"]);
}

/** The whole map of unmet Need ids by group id. */
export function unmetNeeds(needs: ReadonlyMap<string, readonly string[]>): StoredMap {
  return userFields(new ThingsUser({ unmetNeeds: needs }), ["unmetGroupNeeds"]);
}

/** The unmet Needs of [user] with those of [groupId] replaced. A group with no unmet Needs leaves the map. */
export function unmetNeedsForGroup(
  user: ThingsUser,
  groupId: string,
  unmetNeedIds: readonly string[],
): Map<string, readonly string[]> {
  const result = new Map(user.unmetNeeds);
  if (unmetNeedIds.length === 0) result.delete(groupId);
  else result.set(groupId, [...new Set(unmetNeedIds)]);
  return result;
}

export function minimumImportanceRequired(minimumImportance: number): StoredMap {
  return userFields(new ThingsUser({ minimumImportanceRequired: minimumImportance }), ["minimumImportanceRequired"]);
}

export function startSessionWithShortTask(value: boolean): StoredMap {
  return userFields(new ThingsUser({ startSessionWithShortTask: value }), ["startSessionWithShortTask"]);
}

/**
 * What a rejection also changes in the person's settings when the person turns [thing] into [edited] first:
 *  - each Need that [edited] adds becomes unmet in the group of the Thing;
 *  - new durations shorten the session to the expected duration of [edited], when there is no session or it is
 *    longer (the session restarts [now]);
 *  - a new importance above the person's minimum becomes the new minimum.
 * It returns an empty map when none applies.
 */
export function rejectionChanges(user: ThingsUser, thing: Thing, edited: Thing, now: ZonedDate): StoredMap {
  const fields: StoredMap = {};
  const addedNeeds = edited.needs.filter((need) => !thing.needs.includes(need));
  if (addedNeeds.length > 0) {
    const unmet = [...(user.unmetNeeds.get(thing.groupId) ?? []), ...addedNeeds];
    Object.assign(fields, unmetNeeds(unmetNeedsForGroup(user, thing.groupId, unmet)));
  }
  const durationsChanged = edited.durationMin !== thing.durationMin || edited.durationMax !== thing.durationMax;
  if (durationsChanged && (user.sessionDuration === null || user.sessionDuration > edited.expectedDuration)) {
    Object.assign(fields, sessionDuration(edited.expectedDuration, now));
  }
  if (edited.importance !== thing.importance && edited.importance > user.minimumImportanceRequired) {
    Object.assign(fields, minimumImportanceRequired(edited.importance));
  }
  return fields;
}
