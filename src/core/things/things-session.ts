import { EvaError } from "../../shared/errors.ts";
import type { GroupAvoidanceType } from "./engine/models.ts";
import * as mutations from "./engine/mutations.ts";
import { getSorted, heldBackByUnmetNeeds, pickActiveThing, validNeedIdsByGroup } from "./engine/prioritization.ts";
import { userFieldsToMap } from "./engine/stored.ts";
import { ThingSet } from "./engine/thing-set.ts";
import { ThingsUser } from "./engine/user.ts";
import type { Duration, ZonedDate } from "./engine/zoned-date.ts";
import type { Session } from "./session-file.ts";
import type { SessionWriter } from "./session-writer.ts";
import type { ThingPaths } from "./thing-paths.ts";
import type { ThingEntry, ThingsOwner } from "./thing-scan.ts";
import type { ThingWriter } from "./thing-writer.ts";
import { requireText, type ThingsReader, type ThingsState } from "./things-state.ts";

export interface SessionView {
  readonly session: Session;
  readonly active: ThingEntry | null;
  readonly remaining: Duration;
  /** What Eva could not read in the session file. */
  readonly problems: readonly string[];
}

export interface Pick {
  readonly active: ThingEntry | null;
  /** Why no Thing became active: no session time is left, or nothing can be done now. */
  readonly reason: "picked" | "noSessionTime" | "nothingToDo";
  /** How many Things only an unmet Need holds back, when nothing can be done. */
  readonly heldBack: number;
}

export interface PickOptions {
  /** The first pick of a session: a short Thing when the person wants that. */
  readonly firstOfSession?: boolean;
  /** The ids or paths of the Things that the person does not want now. */
  readonly avoid?: readonly string[];
  /** The time to pick for, in place of the time left in the session. */
  readonly availableTime?: Duration;
}

/** What a pick would give now, as `previewPick` says, with the Things themselves. */
export interface PickPreview {
  readonly thing: ThingEntry | null;
  readonly reason: Pick["reason"];
  /** The Things that only an unmet Need holds back, when nothing can be done. */
  readonly heldBack: readonly ThingEntry[];
}

export interface SessionSettings {
  readonly avoidedGroups?: readonly string[];
  readonly groupAvoidanceType?: GroupAvoidanceType;
  readonly minimumImportanceRequired?: number;
  readonly startSessionWithShortTask?: boolean;
}

/** A whole session, as the outside app had it (#1416). */
export interface SessionImport {
  readonly sessionStart: ZonedDate | null;
  readonly sessionDuration: Duration | null;
  readonly activeThing: string | null;
  readonly activeSince: ZonedDate | null;
  readonly unmetNeeds: readonly string[];
  readonly avoidedFolders: readonly string[];
  readonly groupAvoidanceType: GroupAvoidanceType;
  readonly minimumImportanceRequired: number;
  readonly startSessionWithShortTask: boolean;
}

export interface ThingsSessionOptions {
  readonly owner: ThingsOwner;
  readonly reader: ThingsReader;
  readonly paths: ThingPaths;
  readonly sessions: SessionWriter;
  readonly writer: ThingWriter;
}

/**
 * Owns the rules of the session of one owner: its start and end, its settings, the Needs that are not met, and the pick
 * of the active Thing. `SessionWriter` writes the files.
 */
export class ThingsSession {
  private readonly options: ThingsSessionOptions;
  private readonly reader: ThingsReader;
  private readonly paths: ThingPaths;
  private readonly sessions: SessionWriter;
  private readonly writer: ThingWriter;

  constructor(options: ThingsSessionOptions) {
    this.options = options;
    this.reader = options.reader;
    this.paths = options.paths;
    this.sessions = options.sessions;
    this.writer = options.writer;
  }

  view(): SessionView {
    const state = this.reader.read();
    return {
      session: state.session,
      active: this.reader.activeEntry(state),
      remaining: state.user.getRemainingSessionTime(state.now),
      problems: state.sessionProblems,
    };
  }

  /**
   * Starts a session of [length] now. As in the app, an active Thing stays active. With none, Eva picks the first
   * Thing: a short one when the person wants that.
   */
  startSession(length: Duration): Pick {
    const state = this.writer.prepareWrite();
    this.sessions.writeSession(state, mutations.sessionDuration(length, state.now));
    const active = this.reader.activeEntry(this.reader.read());
    if (active !== null) return { active, reason: "picked", heldBack: 0 };
    return this.pickActive({ firstOfSession: true });
  }

  /**
   * Ends the session. The app then asks whether the person finished the active Thing: [clearActive] is the answer
   * that it was not finished, and clears it.
   */
  endSession(options: { readonly clearActive?: boolean } = {}): SessionView {
    const state = this.writer.prepareWrite();
    this.sessions.writeSession(state, {
      ...mutations.sessionDuration(0, state.now),
      ...(options.clearActive === true ? mutations.setActiveThing(state.user, null, false, state.now) : {}),
    });
    return this.view();
  }

  /** The Needs that the person does not meet now. A name that the list does not have joins the list. */
  setUnmetNeeds(names: readonly string[]): SessionView {
    const state = this.reader.read();
    const spelled = this.sessions.spelledNeeds(names);
    this.sessions.addNeeds(spelled.newNeeds);
    this.sessions.writeUnmet(state, spelled.names);
    return this.view();
  }

  setSessionSettings(settings: SessionSettings): SessionView {
    const minimum = settings.minimumImportanceRequired;
    if (minimum !== undefined && !(minimum >= 0 && minimum <= 1))
      throw new EvaError("thing_invalid", "The minimum importance must be a number from 0 to 1.");
    const state = this.reader.read();
    this.sessions.writeSession(state, {
      ...(settings.avoidedGroups === undefined
        ? {}
        : mutations.avoidedGroups(settings.avoidedGroups.map((folder) => this.paths.cleanFolder(folder)))),
      ...(settings.groupAvoidanceType === undefined ? {} : mutations.groupAvoidanceType(settings.groupAvoidanceType)),
      ...(settings.minimumImportanceRequired === undefined
        ? {}
        : mutations.minimumImportanceRequired(settings.minimumImportanceRequired)),
      ...(settings.startSessionWithShortTask === undefined
        ? {}
        : mutations.startSessionWithShortTask(settings.startSessionWithShortTask)),
    });
    return this.view();
  }

  /**
   * Replaces the whole session with one that the outside app had (#1416), with its own start and active date, so
   * both engines see the same session. An active Thing that the vault does not have is not kept.
   */
  importSession(input: SessionImport): SessionView {
    const state = this.writer.prepareWrite();
    if (!(input.minimumImportanceRequired >= 0 && input.minimumImportanceRequired <= 1))
      throw new EvaError("thing_invalid", "The minimum importance must be a number from 0 to 1.");
    const avoided = input.avoidedFolders.map((folder) => this.paths.cleanFolder(folder));
    const spelled = this.sessions.spelledNeeds(input.unmetNeeds);
    const active =
      input.activeThing === null ? undefined : state.entries.find(({ thing }) => thing.id === input.activeThing);
    const user = new ThingsUser({
      id: this.options.owner,
      activeThing: active === undefined ? null : input.activeThing,
      activeThingGroup: active?.thing.groupId ?? null,
      activeThingSetDate: active === undefined ? null : input.activeSince,
      sessionStart: input.sessionStart,
      sessionDuration: input.sessionDuration,
      avoidedGroups: avoided,
      unmetNeeds: new Map([[this.reader.ownFolder, spelled.names]]),
      groupAvoidanceType: input.groupAvoidanceType,
      minimumImportanceRequired: input.minimumImportanceRequired,
      startSessionWithShortTask: input.startSessionWithShortTask,
    });
    this.sessions.addNeeds(spelled.newNeeds);
    this.sessions.writeSession(state, userFieldsToMap(user));
    return this.view();
  }

  /**
   * Picks the active Thing as the original does: the best Thing for the time left in the session, with every
   * setting of the session. [avoid] holds the ids or paths that the person does not want now. When nothing can be
   * done, the active Thing stays as it is.
   */
  pickActive(options: PickOptions = {}): Pick {
    const state = this.writer.prepareWrite();
    const choice = this.choose(state, options);
    if (choice.thing === null) return { active: null, reason: choice.reason, heldBack: choice.heldBack.length };
    const id = this.writer.storeId(state, choice.thing);
    const fresh = this.reader.read();
    const stored = this.reader.find(fresh, id);
    this.sessions.writeSession(fresh, mutations.setActiveThing(fresh.user, stored.thing, false, fresh.now));
    return { active: stored, reason: "picked", heldBack: 0 };
  }

  /**
   * The Thing that `pickActive` would pick now, with the same options, and the Things that only an unmet Need holds
   * back when it would pick none (#1413). It never writes, so the home page can say what comes next.
   */
  previewPick(options: PickOptions = {}): PickPreview {
    return this.choose(this.reader.read(), options);
  }

  private choose(state: ThingsState, options: PickOptions): PickPreview {
    const availableTime = options.availableTime ?? state.user.getRemainingSessionTime(state.now);
    if (availableTime <= 0) return { thing: null, reason: "noSessionTime", heldBack: [] };
    const avoidSelecting = new ThingSet(
      (options.avoid ?? []).map((reference) => this.reader.find(state, reference).thing),
    );
    const preferShortDuration = state.user.startSessionWithShortTask && options.firstOfSession === true;
    const picked = pickActiveThing({
      user: state.user,
      allThings: state.things,
      groups: state.groups,
      date: state.now,
      availableTime,
      avoidSelecting,
      preferShortDuration,
    });
    if (picked !== null)
      return { thing: this.reader.find(state, requireText(picked.id)), reason: "picked", heldBack: [] };
    const heldBack = heldBackByUnmetNeeds({
      user: state.user,
      allThings: state.things,
      groups: state.groups,
      date: state.now,
      availableTime,
      avoidSelecting,
    });
    return {
      thing: null,
      reason: "nothingToDo",
      heldBack: [...heldBack].map((thing) => this.reader.find(state, requireText(thing.id))),
    };
  }

  /** Makes the Thing of [reference] the active Thing, as the app's Thing preview does. Null clears it. */
  setActive(reference: string | null): SessionView {
    const state = this.writer.prepareWrite();
    if (reference === null) {
      this.sessions.writeSession(state, mutations.setActiveThing(state.user, null, false, state.now));
      return this.view();
    }
    const entry = this.reader.find(state, reference);
    if (entry.thing.deletionDate !== null)
      throw new EvaError("thing_invalid", "A deleted Thing cannot be the active Thing. Restore it first.");
    const id = this.writer.storeId(state, entry);
    const fresh = this.reader.read();
    this.sessions.writeSession(
      fresh,
      mutations.setActiveThing(fresh.user, this.reader.find(fresh, id).thing, false, fresh.now),
    );
    return this.view();
  }

  /**
   * Every doable Thing, from best to worst, as the app's sorted list: with the settings of the session, but with no
   * unmet Need, as the app passes none. The time is [availableTime], else the time left in the session.
   */
  sorted(availableTime?: Duration): ThingEntry[] {
    const state = this.reader.read();
    const time = availableTime ?? state.user.getRemainingSessionTime(state.now);
    const sorted = getSorted({
      allThings: new ThingSet(state.things),
      date: state.now,
      endAvailableTime: state.now.add(time),
      avoidedGroups: state.user.avoidedGroups,
      groupAvoidanceType: state.user.groupAvoidanceType,
      unmetNeeds: null,
      minimumImportance: state.user.minimumImportanceRequired,
      validNeedIdsByGroup: validNeedIdsByGroup(state.groups),
    });
    return sorted.map((thing) => this.reader.find(state, requireText(thing.id)));
  }
}
