/** The session fields of the person: the part of `UserFS` of the original that the engine reads. */
import type { GroupAvoidanceType, ThingRef } from "./models.ts";
import type { Duration, ZonedDate } from "./zoned-date.ts";

export interface ThingsUserFields {
  readonly id: string | null;
  /** The id of the Thing that the person works on now. */
  readonly activeThing: string | null;
  /** The group id of the active Thing. */
  readonly activeThingGroup: string | null;
  readonly sessionStart: ZonedDate | null;
  readonly activeThingSetDate: ZonedDate | null;
  readonly sessionDuration: Duration | null;
  readonly avoidedGroups: readonly string[];
  readonly daysUntilAutomaticDeletionOfFinalizedThings: number;
  readonly daysUntilPermanentDeletionOfDeletedThings: number;
  /**
   * The unmet Need ids by group id. A Need is met unless the person marked it as unmet. Stored as
   * `unmetGroupNeeds`.
   */
  readonly unmetNeeds: ReadonlyMap<string, readonly string[]>;
  readonly groupAvoidanceType: GroupAvoidanceType;
  /** Things with a lower importance are never recommended. */
  readonly minimumImportanceRequired: number;
  /** The first Thing of a new session is a short one, to build momentum. */
  readonly startSessionWithShortTask: boolean;
}

const userDefaults: ThingsUserFields = {
  id: null,
  activeThing: null,
  activeThingGroup: null,
  sessionStart: null,
  activeThingSetDate: null,
  sessionDuration: null,
  avoidedGroups: [],
  daysUntilAutomaticDeletionOfFinalizedThings: 7,
  daysUntilPermanentDeletionOfDeletedThings: 30,
  unmetNeeds: new Map(),
  groupAvoidanceType: "deprioritize",
  minimumImportanceRequired: 0,
  startSessionWithShortTask: true,
};

export class ThingsUser implements ThingsUserFields {
  readonly id: string | null;
  readonly activeThing: string | null;
  readonly activeThingGroup: string | null;
  readonly sessionStart: ZonedDate | null;
  readonly activeThingSetDate: ZonedDate | null;
  readonly sessionDuration: Duration | null;
  readonly avoidedGroups: readonly string[];
  readonly daysUntilAutomaticDeletionOfFinalizedThings: number;
  readonly daysUntilPermanentDeletionOfDeletedThings: number;
  readonly unmetNeeds: ReadonlyMap<string, readonly string[]>;
  readonly groupAvoidanceType: GroupAvoidanceType;
  readonly minimumImportanceRequired: number;
  readonly startSessionWithShortTask: boolean;

  constructor(fields: Partial<ThingsUserFields> = {}) {
    const all = { ...userDefaults, ...fields };
    this.id = all.id;
    this.activeThing = all.activeThing;
    this.activeThingGroup = all.activeThingGroup;
    this.sessionStart = all.sessionStart;
    this.activeThingSetDate = all.activeThingSetDate;
    this.sessionDuration = all.sessionDuration;
    this.avoidedGroups = [...new Set(all.avoidedGroups)];
    this.daysUntilAutomaticDeletionOfFinalizedThings = all.daysUntilAutomaticDeletionOfFinalizedThings;
    this.daysUntilPermanentDeletionOfDeletedThings = all.daysUntilPermanentDeletionOfDeletedThings;
    this.unmetNeeds = all.unmetNeeds;
    this.groupAvoidanceType = all.groupAvoidanceType;
    this.minimumImportanceRequired = all.minimumImportanceRequired;
    this.startSessionWithShortTask = all.startSessionWithShortTask;
  }

  get activeThingRef(): ThingRef | null {
    return this.activeThing !== null && this.activeThingGroup !== null
      ? { thingId: this.activeThing, groupId: this.activeThingGroup }
      : null;
  }

  /** The unmet Need ids of a group: none when the group is not in the map. */
  getUnmetNeedsForGroup(groupId: string): readonly string[] {
    return this.unmetNeeds.get(groupId) ?? [];
  }

  isNeedUnmet(groupId: string, needId: string): boolean {
    return this.unmetNeeds.get(groupId)?.includes(needId) ?? false;
  }

  isNeedCovered(groupId: string, needId: string): boolean {
    return !this.isNeedUnmet(groupId, needId);
  }

  /** The time left in the session at [date]: zero with no session, before it starts, and after it ends. */
  getRemainingSessionTime(date: ZonedDate): Duration {
    if (this.sessionDuration === null || this.sessionStart === null) return 0;
    const elapsed = date.difference(this.sessionStart);
    if (elapsed < 0) return 0;
    const remaining = this.sessionDuration - elapsed;
    return remaining < 0 ? 0 : remaining;
  }
}
