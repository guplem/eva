/**
 * Every operation on the Things, the Needs and the session of one owner (#1410). Each operation reads the files
 * again, so a change by hand is never hidden by a copy in memory. Each change goes through a mutation of the
 * engine, and each pick through its prioritization. Every operation is synchronous, so two front ends of one
 * instance never write at once.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { readTextTolerant, writeFileAtomic } from "../../shared/files.ts";
import type { Clock } from "../../shared/clock.ts";
import { readLifePlaces } from "../settings/life-places.ts";
import { FrequencyData, NeedDefinition, ThingGroup, type GroupAvoidanceType } from "./engine/models.ts";
import * as mutations from "./engine/mutations.ts";
import { frequencyKeys } from "./engine/mutations.ts";
import {
  getBest,
  getSorted,
  heldBackByUnmetNeeds,
  pickActiveThing,
  validNeedIdsByGroup,
} from "./engine/prioritization.ts";
import { thingToMap, userFieldsToMap, type StoredMap, type StoredValue } from "./engine/stored.ts";
import { Dependency, type Thing, type ThingFields } from "./engine/thing.ts";
import { ThingSet } from "./engine/thing-set.ts";
import { ThingsUser } from "./engine/user.ts";
import { duration, ZonedDate, type Duration } from "./engine/zoned-date.ts";
import {
  canonicalNeedName,
  findNeed,
  needsFileName,
  parseNeeds,
  withNeed,
  withoutNeed,
  type Need,
} from "./needs-file.ts";
import { parseSession, sessionFileName, writeSessionFields, type Session } from "./session-file.ts";
import { provisionalIdPrefix, readHeader, readThingFile, thingFileSuffix, writeThingFields } from "./thing-file.ts";
import {
  groupOfPath,
  maxThingFileBytes,
  nameOfPath,
  ownerFolders,
  scanThings,
  skipsFolder,
  type BrokenThingFile,
  type ThingEntry,
  type ThingsOwner,
} from "./thing-scan.ts";

/** The original erases a deleted Thing after these days. */
const daysUntilErase = 30;
/** A file name keeps at most this many characters of the name, so the path fits on Windows. */
const maxFileNameLength = 120;
/** Eva's own work has no session end. A long span lets the duration of a Thing never hold it back. */
const readyWindow = duration({ days: 365 });

export interface ThingsServiceOptions {
  readonly vaultPath: string;
  readonly owner: ThingsOwner;
  readonly clock: Clock;
  /** The person's IANA time zone. Every date that the engine gets is in it. */
  readonly timeZone: () => string;
  /** The folders whose subfolders are cases. Default: the case place of the life places setting. */
  readonly caseFolders?: (() => readonly string[]) | undefined;
  readonly newId?: (() => string) | undefined;
  /**
   * Called after each write of a Thing by an operation, with the Thing as it is now on the disk. A write of outside
   * data (`setHeaderData`) does not call it: the calendar sync writes so, and must not wake itself (#1414).
   */
  readonly onChange?: ((entry: ThingEntry) => void) | undefined;
  /** Called after each write of the session file or of the list of Needs. */
  readonly onSessionChange?: (() => void) | undefined;
}

export interface ThingList {
  readonly things: readonly ThingEntry[];
  readonly broken: readonly BrokenThingFile[];
}

export interface ListOptions {
  /** Also list the Things that are fully finished. Lists hide them by default (#1410). */
  readonly includeFinished?: boolean;
  readonly includeDeleted?: boolean;
  /** Only the Things in this folder or below it, from the vault root. */
  readonly folder?: string;
}

/** The fields that a person sets on a Thing. The id and the group are not among them: the file holds them. */
export type ThingChanges = Partial<Omit<ThingFields, "id" | "groupId" | "creationId">>;

export interface NewThing {
  readonly name: string;
  /** The folder from the vault root. Default: `Life/Things` for the person, `.eva/Things` for Eva. */
  readonly folder?: string;
  readonly fields?: ThingChanges;
  /** The id of the new Thing. Default: a new UUID. An import keeps the id of its source (#1416). */
  readonly id?: string;
}

export interface SessionView {
  readonly session: Session;
  readonly active: ThingEntry | null;
  readonly remaining: Duration;
  /** What Eva could not read in the session file. */
  readonly problems: readonly string[];
}

/** What a view of the Things needs: a front end computes each state from it, with no read of its own. */
export interface ThingsOverview {
  readonly zone: string;
  readonly now: ZonedDate;
  /** Every Thing, also a finished and a deleted one. */
  readonly entries: readonly ThingEntry[];
  readonly broken: readonly BrokenThingFile[];
  readonly needs: readonly Need[];
  readonly session: Session;
  /** The time left in the session. */
  readonly remaining: Duration;
  readonly things: ThingSet;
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

interface State {
  readonly zone: string;
  readonly now: ZonedDate;
  readonly entries: readonly ThingEntry[];
  readonly broken: readonly BrokenThingFile[];
  readonly needs: readonly Need[];
  readonly session: Session;
  readonly sessionProblems: readonly string[];
  readonly things: ThingSet;
  readonly user: ThingsUser;
  readonly groups: readonly ThingGroup[];
}

const forbiddenInFileName = /[\\/:*?"<>|\p{Cc}]/gu;

/** Windows opens a device for these names, whatever the extension, so the data of such a file goes nowhere. */
const deviceName = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/iu;

/**
 * [name] as a file name: no character that a file system refuses, no dot or space at the end and no device name
 * (Windows). Windows and Linux share a vault, so the rules hold on both.
 */
export function fileNameOf(name: string): string {
  const safe = Array.from(name.replace(forbiddenInFileName, "-").trim())
    .slice(0, maxFileNameLength)
    .join("")
    .replace(/[. ]+$/u, "");
  if (safe === "") return "Thing";
  return deviceName.test(safe) ? `_${safe}` : safe;
}

/** True for a folder name that Windows refuses or treats as a device. */
const badFolderName = (part: string): boolean =>
  new RegExp(forbiddenInFileName.source, "u").test(part) || /[. ]$/u.test(part) || deviceName.test(part);

export class ThingsService {
  private readonly options: ThingsServiceOptions;

  constructor(options: ThingsServiceOptions) {
    this.options = options;
  }

  /** Whose Things these are: the person's, or Eva's own work. */
  get owner(): ThingsOwner {
    return this.options.owner;
  }

  /** The folder of the owner's own files: the Needs, the session, and the Things with no project or case. */
  get ownFolder(): string {
    return ownerFolders[this.options.owner];
  }

  list(options: ListOptions = {}): ThingList {
    const state = this.read();
    const folder = options.folder === undefined ? null : this.cleanFolder(options.folder);
    const things = state.entries.filter(
      ({ thing, path }) =>
        (options.includeDeleted === true || thing.deletionDate === null) &&
        (options.includeFinished === true || !thing.fullyFinished(state.now)) &&
        (folder === null || path.normalize("NFC").toLowerCase().startsWith(`${folder.toLowerCase()}/`)),
    );
    return { things, broken: state.broken };
  }

  /** The Thing with this id, or the Thing file at this vault path. */
  get(reference: string): ThingEntry {
    return this.find(this.read(), reference);
  }

  create(input: NewThing): ThingEntry {
    const state = this.prepareWrite();
    const folder = this.cleanFolder(input.folder ?? this.ownFolder);
    const name = input.name.trim();
    const path = this.freePath(folder, name, null);
    const created = mutations.create(groupOfPath(path, this.caseFolders()), name, state.now);
    const known = this.known(state, input.fields ?? {});
    const thing = created.copyWith({ ...known.changes, id: this.givenId(state, input.id) ?? this.newId() });
    this.check(thing, known.state);
    const text = writeThingFields(null, { ...thingToMap(thing), name: this.headerName(path, thing.name) }, state.zone);
    this.checkReadable(state, path, text);
    this.addNeeds(known.newNeeds);
    this.write(path, text);
    return this.changed(path);
  }

  edit(reference: string, changes: ThingChanges): ThingEntry {
    const state = this.prepareWrite();
    const known = this.known(state, changes);
    const entry = this.find(known.state, this.find(state, reference).path);
    const edited = entry.thing.copyWith(known.changes);
    this.check(edited, known.state);
    return this.writeThing(known.state, entry, mutations.edit(entry.thing, edited, state.now), known.newNeeds);
  }

  complete(reference: string, at?: ZonedDate): ThingEntry {
    const state = this.prepareWrite();
    const entry = this.find(state, reference);
    const written = this.writeThing(state, entry, mutations.complete(entry.thing, at ?? state.now, state.now));
    this.leaveActive(state, entry);
    return written;
  }

  /**
   * Completes the Thing for good (#1415): a Thing that repeats ends too. A Thing with a total of repetitions ends at
   * this completion. Any other ends with a finish date now. The Thing stays, finished, as the original keeps it.
   */
  completeForGood(reference: string): ThingEntry {
    const state = this.prepareWrite();
    const entry = this.find(state, reference);
    const completion = mutations.complete(entry.thing, state.now, state.now);
    const completed = entry.thing.copyWith({ completionDates: [...entry.thing.completionDates, state.now] });
    const ended =
      completed.repetitionsUnit === "total"
        ? completed.copyWith({ repetitions: Math.min(completed.repetitions, completed.completionDates.length) })
        : completed.copyWith({ finishDate: state.now });
    const written = this.writeThing(state, entry, { ...completion, ...mutations.edit(completed, ended, state.now) });
    this.leaveActive(state, entry);
    return written;
  }

  /**
   * The first Thing that is ready now, in the order of the engine, or null (#1415). It is for Eva's own work, so
   * the session plays no part: no end, every Need met, no avoided folder and no minimum importance. [avoid] holds
   * the ids or paths to leave out. It writes nothing.
   */
  nextReady(options: { readonly avoid?: readonly string[] } = {}): ThingEntry | null {
    const state = this.read();
    // A Thing to avoid can be gone, such as one that its run deleted: it is no error.
    const avoid = (options.avoid ?? []).flatMap((reference) => {
      try {
        return [this.find(state, reference).thing];
      } catch {
        return [];
      }
    });
    const best = getBest({
      allThings: state.things,
      avoidSelecting: new ThingSet(avoid),
      date: state.now,
      availableTime: readyWindow,
      avoidedGroups: [],
      groupAvoidanceType: "deprioritize",
      unmetNeeds: null,
      minimumImportance: 0,
      validNeedIdsByGroup: new Map(),
    });
    return best === null ? null : this.find(state, requireText(best.id));
  }

  removeCompletion(reference: string, completionDate: ZonedDate): ThingEntry {
    const state = this.prepareWrite();
    const entry = this.find(state, reference);
    return this.writeThing(state, entry, mutations.removeCompletion(entry.thing, completionDate, state.now));
  }

  /**
   * Rejects the Thing for now. [changes] are what the person says about it first, such as a Need that is not met
   * ("it rains"): they change the Thing, and the session as the original does (`rejectionChanges`).
   */
  reject(reference: string, changes: ThingChanges = {}): ThingEntry {
    const state = this.prepareWrite();
    const known = this.known(state, changes);
    const entry = this.find(known.state, this.find(state, reference).path);
    const edited = entry.thing.copyWith(known.changes);
    this.check(edited, known.state);
    // A person who says that a Thing repeats too often did it recently, so the app records a completion.
    const frequencyChanged = frequencyKeys.some((key) => key in changes);
    const done =
      frequencyChanged &&
      mutations.rejectionFrequencyMeansDone(
        new FrequencyData(edited.repetitions, edited.repetitionsUnit, edited.wait, edited.waitUnit, edited.finishDate),
      ) &&
      !entry.thing.temporallyOrFullyFinished(state.now);
    const written = this.writeThing(
      state,
      entry,
      {
        ...mutations.edit(entry.thing, edited, state.now),
        ...(done ? mutations.complete(entry.thing, state.now, state.now) : {}),
        ...mutations.reject(state.now),
      },
      known.newNeeds,
    );
    const sessionChanges = mutations.rejectionChanges(state.user, entry.thing, edited, state.now);
    if (Object.keys(sessionChanges).length > 0) this.writeSession(state, sessionChanges);
    this.leaveActive(this.read(), entry);
    return written;
  }

  delete(reference: string): ThingEntry {
    const state = this.prepareWrite();
    const entry = this.find(state, reference);
    const written = this.writeThing(state, entry, mutations.softDeleteSwitch(entry.thing, state.now, true));
    this.leaveActive(state, entry);
    return written;
  }

  restore(reference: string): ThingEntry {
    const state = this.prepareWrite();
    const entry = this.find(state, reference);
    return this.writeThing(state, entry, mutations.softDeleteSwitch(entry.thing, state.now, false));
  }

  /** Moves the file to [folder]. Its group follows the folder. A dependency names it by id, so nothing breaks. */
  move(reference: string, folder: string): ThingEntry {
    const state = this.prepareWrite();
    const entry = this.find(state, reference);
    const target = this.cleanFolder(folder);
    const path = this.freePath(target, requireText(entry.thing.name), entry.path);
    if (path === entry.path) return entry;
    this.storeId(state, entry);
    const stored = this.findPath(entry.path);
    const text = writeThingFields(
      this.readThingText(stored),
      { name: this.headerName(path, entry.thing.name) },
      state.zone,
    );
    this.moveFile(entry.path, path);
    this.write(path, text);
    return this.changed(path);
  }

  /**
   * Erases each Thing 30 days after its deletion, as the original does, and removes the dependencies on it first.
   * It never deletes a finished Thing (#1410). It runs before each operation that writes. Returns the erased paths.
   */
  cleanUp(): string[] {
    return this.eraseOld(this.read());
  }

  /** The value of one key of outside data in the header of the Thing, such as `calendar`, or undefined. */
  headerData(reference: string, key: string): unknown {
    return this.header(reference)[key];
  }

  /** Every key of the header of the Thing, with one read of its file. */
  header(reference: string): Readonly<Record<string, unknown>> {
    const entry = this.find(this.read(), reference);
    return readHeader(this.readThingText(entry));
  }

  /**
   * Writes one key of outside data into the header, or removes it with null. It changes no field of the engine
   * and no `updateDate`: outside data is no change of the Thing. The file gets a real id first.
   */
  setHeaderData(reference: string, key: string, value: StoredValue): ThingEntry {
    const state = this.read();
    const entry = this.find(state, reference);
    if (key === "name" || key in thingToMap(entry.thing))
      throw new EvaError("thing_invalid", `"${key}" is a field of the Thing, not outside data.`);
    const id = this.storeId(state, entry);
    const stored = this.find(this.read(), id);
    const text = writeThingFields(this.readThingText(stored), { [key]: value }, state.zone);
    this.checkReadable(state, stored.path, text);
    this.write(stored.path, text);
    return this.findPath(stored.path);
  }

  /** The Thing with a real id: a file with only a provisional one gets its id written first. */
  withStoredId(reference: string): ThingEntry {
    const state = this.read();
    const entry = this.find(state, reference);
    if (entry.storedId) return entry;
    const id = this.storeId(state, entry);
    return this.find(this.read(), id);
  }

  needs(): readonly Need[] {
    return this.readNeeds();
  }

  /** Adds a Need, or changes the sentence of the Need with this name. */
  saveNeed(name: string, sentence: string): readonly Need[] {
    const clean = name.trim();
    if (clean === "" || /[\r\n:*]/u.test(clean) || /[\r\n]/u.test(sentence))
      throw new EvaError(
        "thing_invalid",
        "A Need needs a name of one line with no : or *, and a sentence of one line.",
      );
    const found = findNeed(this.readNeeds(), clean);
    this.writeNeedsText(
      withNeed(this.readOwnFile(needsFileName), { name: found?.name ?? clean, sentence: sentence.trim() }),
    );
    return this.readNeeds();
  }

  /** Removes a Need from the list and from the unmet Needs. A Thing that names it no longer waits for it. */
  removeNeed(name: string): readonly Need[] {
    const state = this.read();
    const found = findNeed(state.needs, name);
    if (found === undefined) return state.needs;
    this.writeNeedsText(withoutNeed(this.readOwnFile(needsFileName) ?? "", found.name));
    const next = this.readNeeds();
    if (state.session.unmetNeeds.includes(found.name))
      this.writeUnmet(
        state,
        state.session.unmetNeeds.filter((unmet) => unmet !== found.name),
      );
    return next;
  }

  session(): SessionView {
    const state = this.read();
    return {
      session: state.session,
      active: this.activeEntry(state),
      remaining: state.user.getRemainingSessionTime(state.now),
      problems: state.sessionProblems,
    };
  }

  /**
   * Starts a session of [length] now. As in the app, an active Thing stays active. With none, Eva picks the first
   * Thing: a short one when the person wants that.
   */
  startSession(length: Duration): Pick {
    const state = this.prepareWrite();
    this.writeSession(state, mutations.sessionDuration(length, state.now));
    const active = this.activeEntry(this.read());
    if (active !== null) return { active, reason: "picked", heldBack: 0 };
    return this.pickActive({ firstOfSession: true });
  }

  /**
   * Ends the session. The app then asks whether the person finished the active Thing: [clearActive] is the answer
   * that it was not finished, and clears it.
   */
  endSession(options: { readonly clearActive?: boolean } = {}): SessionView {
    const state = this.prepareWrite();
    this.writeSession(state, {
      ...mutations.sessionDuration(0, state.now),
      ...(options.clearActive === true ? mutations.setActiveThing(state.user, null, false, state.now) : {}),
    });
    return this.session();
  }

  /** The Needs that the person does not meet now. A name that the list does not have joins the list. */
  setUnmetNeeds(names: readonly string[]): SessionView {
    const state = this.read();
    const spelled = this.spelledNeeds(names);
    this.addNeeds(spelled.newNeeds);
    this.writeUnmet(state, spelled.names);
    return this.session();
  }

  setSessionSettings(settings: SessionSettings): SessionView {
    const minimum = settings.minimumImportanceRequired;
    if (minimum !== undefined && !(minimum >= 0 && minimum <= 1))
      throw new EvaError("thing_invalid", "The minimum importance must be a number from 0 to 1.");
    const state = this.read();
    this.writeSession(state, {
      ...(settings.avoidedGroups === undefined
        ? {}
        : mutations.avoidedGroups(settings.avoidedGroups.map((folder) => this.cleanFolder(folder)))),
      ...(settings.groupAvoidanceType === undefined ? {} : mutations.groupAvoidanceType(settings.groupAvoidanceType)),
      ...(settings.minimumImportanceRequired === undefined
        ? {}
        : mutations.minimumImportanceRequired(settings.minimumImportanceRequired)),
      ...(settings.startSessionWithShortTask === undefined
        ? {}
        : mutations.startSessionWithShortTask(settings.startSessionWithShortTask)),
    });
    return this.session();
  }

  /**
   * Replaces the whole session with one that the outside app had (#1416), with its own start and active date, so
   * both engines see the same session. An active Thing that the vault does not have is not kept.
   */
  importSession(input: SessionImport): SessionView {
    const state = this.prepareWrite();
    if (!(input.minimumImportanceRequired >= 0 && input.minimumImportanceRequired <= 1))
      throw new EvaError("thing_invalid", "The minimum importance must be a number from 0 to 1.");
    const avoided = input.avoidedFolders.map((folder) => this.cleanFolder(folder));
    const spelled = this.spelledNeeds(input.unmetNeeds);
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
      unmetNeeds: new Map([[this.ownFolder, spelled.names]]),
      groupAvoidanceType: input.groupAvoidanceType,
      minimumImportanceRequired: input.minimumImportanceRequired,
      startSessionWithShortTask: input.startSessionWithShortTask,
    });
    this.addNeeds(spelled.newNeeds);
    this.writeSession(state, userFieldsToMap(user));
    return this.session();
  }

  /**
   * Picks the active Thing as the original does: the best Thing for the time left in the session, with every
   * setting of the session. [avoid] holds the ids or paths that the person does not want now. When nothing can be
   * done, the active Thing stays as it is.
   */
  pickActive(options: PickOptions = {}): Pick {
    const state = this.prepareWrite();
    const choice = this.choose(state, options);
    if (choice.thing === null) return { active: null, reason: choice.reason, heldBack: choice.heldBack.length };
    const id = this.storeId(state, choice.thing);
    const fresh = this.read();
    const stored = this.find(fresh, id);
    this.writeSession(fresh, mutations.setActiveThing(fresh.user, stored.thing, false, fresh.now));
    return { active: stored, reason: "picked", heldBack: 0 };
  }

  /**
   * The Thing that `pickActive` would pick now, with the same options, and the Things that only an unmet Need holds
   * back when it would pick none (#1413). It never writes, so the home page can say what comes next.
   */
  previewPick(options: PickOptions = {}): PickPreview {
    return this.choose(this.read(), options);
  }

  private choose(state: State, options: PickOptions): PickPreview {
    const availableTime = options.availableTime ?? state.user.getRemainingSessionTime(state.now);
    if (availableTime <= 0) return { thing: null, reason: "noSessionTime", heldBack: [] };
    const avoidSelecting = new ThingSet((options.avoid ?? []).map((reference) => this.find(state, reference).thing));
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
    if (picked !== null) return { thing: this.find(state, requireText(picked.id)), reason: "picked", heldBack: [] };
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
      heldBack: [...heldBack].map((thing) => this.find(state, requireText(thing.id))),
    };
  }

  /** Every Thing, also a finished and a deleted one, with what a view of them needs. It never writes. */
  overview(): ThingsOverview {
    const state = this.read();
    return {
      zone: state.zone,
      now: state.now,
      entries: state.entries,
      broken: state.broken,
      needs: state.needs,
      session: state.session,
      remaining: state.user.getRemainingSessionTime(state.now),
      things: state.things,
    };
  }

  /** Makes the Thing of [reference] the active Thing, as the app's Thing preview does. Null clears it. */
  setActive(reference: string | null): SessionView {
    const state = this.prepareWrite();
    if (reference === null) {
      this.writeSession(state, mutations.setActiveThing(state.user, null, false, state.now));
      return this.session();
    }
    const entry = this.find(state, reference);
    if (entry.thing.deletionDate !== null)
      throw new EvaError("thing_invalid", "A deleted Thing cannot be the active Thing. Restore it first.");
    const id = this.storeId(state, entry);
    const fresh = this.read();
    this.writeSession(fresh, mutations.setActiveThing(fresh.user, this.find(fresh, id).thing, false, fresh.now));
    return this.session();
  }

  /**
   * Every doable Thing, from best to worst, as the app's sorted list: with the settings of the session, but with no
   * unmet Need, as the app passes none. The time is [availableTime], else the time left in the session.
   */
  sorted(availableTime?: Duration): ThingEntry[] {
    const state = this.read();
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
    return sorted.map((thing) => this.find(state, requireText(thing.id)));
  }

  // Reading.

  private read(): State {
    const zone = this.options.timeZone();
    const now = ZonedDate.fromMicroseconds(this.options.clock.now().getTime() * 1000, zone);
    const scan = scanThings({
      vaultPath: this.options.vaultPath,
      owner: this.options.owner,
      zone,
      caseFolders: this.caseFolders(),
    });
    const needs = this.readNeeds();
    // The engine matches Need names exactly, so each Thing uses the spelling of the list.
    const entries = scan.entries.map((entry) => ({
      ...entry,
      thing: entry.thing.copyWith({ needs: entry.thing.needs.map((need) => canonicalNeedName(needs, need)) }),
    }));
    const { session, problems } = parseSession(this.readOwnFile(sessionFileName), zone);
    const unmet = session.unmetNeeds.map((need) => canonicalNeedName(needs, need));
    const groupIds = [...new Set([...entries.map(({ thing }) => thing.groupId), ...session.avoidedGroups])];
    const definitions = needs.map((need) => new NeedDefinition(need.name, need.name));
    const groups = groupIds.map((groupId) => new ThingGroup(groupId, definitions));
    const active =
      session.activeThing === null ? undefined : entries.find(({ thing }) => thing.id === session.activeThing);
    const user = new ThingsUser({
      id: this.options.owner,
      activeThing: session.activeThing,
      activeThingGroup: active?.thing.groupId ?? null,
      activeThingSetDate: session.activeThingSetDate,
      sessionStart: session.sessionStart,
      sessionDuration: session.sessionDuration,
      avoidedGroups: session.avoidedGroups,
      unmetNeeds: new Map(unmet.length === 0 ? [] : groupIds.map((groupId) => [groupId, unmet])),
      groupAvoidanceType: session.groupAvoidanceType,
      minimumImportanceRequired: session.minimumImportanceRequired,
      startSessionWithShortTask: session.startSessionWithShortTask,
    });
    return {
      zone,
      now,
      entries,
      broken: scan.broken,
      needs,
      session: { ...session, unmetNeeds: unmet },
      sessionProblems: problems,
      things: new ThingSet(entries.map(({ thing }) => thing)),
      user,
      groups,
    };
  }

  private find(state: State, reference: string): ThingEntry {
    const clean = reference.trim().replaceAll("\\", "/").normalize("NFC");
    const found =
      state.entries.find(({ thing }) => thing.id === clean) ??
      state.entries.find(({ path }) => path.normalize("NFC") === clean);
    if (found !== undefined) return found;
    const broken = state.broken.find(({ path }) => path.normalize("NFC") === clean);
    throw new EvaError(
      "thing_not_found",
      broken === undefined
        ? `No Thing has the id or the path "${reference}".`
        : `The Thing file "${broken.path}" is not valid: ${broken.reason}.`,
    );
  }

  /** The Thing file at [path], read again from the disk. */
  private findPath(path: string): ThingEntry {
    return this.find(this.read(), path);
  }

  private activeEntry(state: State): ThingEntry | null {
    const id = state.session.activeThing;
    return id === null ? null : (state.entries.find(({ thing }) => thing.id === id) ?? null);
  }

  private readOwnFile(name: string): string | null {
    return readTextTolerant(join(this.options.vaultPath, this.ownFolder, name));
  }

  private readNeeds(): Need[] {
    return parseNeeds(this.readOwnFile(needsFileName) ?? "");
  }

  /** The text of the file of [entry]. A file that Eva cannot read now is never written: that would lose its text. */
  private readThingText(entry: ThingEntry): string {
    const text = readTextTolerant(join(this.options.vaultPath, entry.path));
    if (text === null) throw new EvaError("thing_not_found", `Eva cannot read the Thing file "${entry.path}" now.`);
    return text;
  }

  private caseFolders(): readonly string[] {
    return this.options.caseFolders?.() ?? [readLifePlaces(this.options.vaultPath).cases];
  }

  // Checks.

  /** [folder] as the files and the session keep it, or a `thing_invalid` error for a folder that Eva refuses. */
  folderPath(folder: string): string {
    return this.cleanFolder(folder);
  }

  /**
   * A folder from the vault root, in the owner's area: the person's Things are outside `.eva/`, Eva's inside. The
   * scan must find a Thing there, so the folder is no link and no folder that the scan skips.
   */
  private cleanFolder(folder: string): string {
    const clean = this.diskCase(
      folder
        .trim()
        .replaceAll("\\", "/")
        .normalize("NFC")
        .replace(/^\/+|\/+$/gu, ""),
    );
    const parts = clean.split("/");
    const inEva = clean === ownerFolders.eva || clean.startsWith(`${ownerFolders.eva}/`);
    const prefixes = parts.map((_, index) => parts.slice(0, index + 1).join("/"));
    const refused =
      parts.some((part) => part === ".." || part === "." || part === "" || badFolderName(part)) ||
      (this.options.owner === "eva" ? !inEva : false) ||
      prefixes.some((prefix) => skipsFolder(prefix, this.options.owner) || this.isLink(prefix));
    if (refused)
      throw new EvaError("thing_invalid", `Eva cannot keep a Thing of this owner in the folder "${folder}".`);
    return clean;
  }

  /**
   * [folder] with each part that exists on the disk in the case that the disk gives it. On Windows, "life/things"
   * opens "Life/Things", and the scan reports the case of the disk.
   */
  private diskCase(folder: string): string {
    const parts: string[] = [];
    for (const part of folder.split("/")) {
      let names: string[] = [];
      try {
        names = readdirSync(join(this.options.vaultPath, ...parts));
      } catch {
        // A folder that does not exist yet keeps the case that the person gave.
      }
      const found =
        names.find((name) => name === part) ??
        names.find((name) => name.normalize("NFC").toLowerCase() === part.toLowerCase());
      parts.push(found ?? part);
    }
    return parts.join("/");
  }

  /** True when [path] exists and is not a real folder, such as a link that leads out of the vault. */
  private isLink(path: string): boolean {
    try {
      return !lstatSync(join(this.options.vaultPath, path)).isDirectory();
    } catch {
      return false;
    }
  }

  private check(thing: Thing, state: State): void {
    if (thing.name === null || thing.name.trim() === "")
      throw new EvaError("thing_invalid", "A Thing needs a name: it is the name of its file.");
    const others = [...state.things].filter((other) => other.id !== thing.id);
    const reason = thing.invalidReason([...others, thing]);
    if (reason !== null) throw new EvaError("thing_invalid", `The Thing is not valid: ${reason}.`);
  }

  /** Refuses [text] when the scan could not read it back, such as an importance of 5. Nothing is written then. */
  private checkReadable(state: State, path: string, text: string): void {
    if (Buffer.byteLength(text, "utf-8") > maxThingFileBytes)
      throw new EvaError("thing_invalid", "The Thing is not valid: its file would be larger than 64 KiB.");
    const groupById = new Map(state.entries.map(({ thing }) => [thing.id, thing.groupId]));
    try {
      readThingFile(text, {
        name: nameOfPath(path),
        groupId: groupOfPath(path, this.caseFolders()),
        zone: state.zone,
        provisionalId: provisionalIdPrefix + path,
        groupOf: (thingId) => groupById.get(thingId) ?? null,
      });
    } catch (error) {
      throw new EvaError("thing_invalid", `The Thing is not valid: ${(error as Error).message}.`, { cause: error });
    }
  }

  /**
   * [changes] ready to write: each Need in the spelling of the list, and each dependency on a file with no id
   * pointed to its new real id (#1410). [newNeeds] join the list once the change is valid (#1410). [state] is
   * read again when a file got an id.
   */
  private known(
    state: State,
    changes: ThingChanges,
  ): { readonly changes: ThingChanges; readonly newNeeds: readonly string[]; readonly state: State } {
    let fields: ThingChanges = Object.fromEntries(
      Object.entries(changes).filter(([key]) => !["id", "groupId", "creationId"].includes(key)),
    );
    let current = state;
    if (changes.dependencies !== undefined) {
      const provisional = changes.dependencies.filter(({ thingId }) => thingId.startsWith(provisionalIdPrefix));
      const stored = new Map(
        provisional.map(({ thingId }) => [thingId, this.storeId(state, this.find(state, thingId))]),
      );
      if (stored.size > 0) current = this.read();
      fields = {
        ...fields,
        dependencies: changes.dependencies.map((dependency) => {
          const id = stored.get(dependency.thingId);
          return id === undefined
            ? dependency
            : new Dependency(id, dependency.groupId, dependency.completionCriteria, dependency.dependantThingId);
        }),
      };
    }
    if (changes.needs === undefined) return { changes: fields, newNeeds: [], state: current };
    const spelled = this.spelledNeeds(changes.needs);
    return { changes: { ...fields, needs: spelled.names }, newNeeds: spelled.newNeeds, state: current };
  }

  /** [names] in the spelling of the list, once each, and the names that the list does not have yet. */
  private spelledNeeds(names: readonly string[]): { readonly names: string[]; readonly newNeeds: string[] } {
    const needs = this.readNeeds();
    const result: string[] = [];
    const newNeeds: string[] = [];
    for (const raw of names) {
      const name = raw.trim();
      if (name === "") continue;
      const found = findNeed([...needs, ...newNeeds.map((need) => ({ name: need, sentence: "" }))], name);
      if (found === undefined) newNeeds.push(name);
      const spelling = found?.name ?? name;
      if (!result.includes(spelling)) result.push(spelling);
    }
    return { names: result, newNeeds };
  }

  // Writing.

  private prepareWrite(): State {
    const state = this.read();
    return this.eraseOld(state).length > 0 ? this.read() : state;
  }

  private eraseOld(state: State): string[] {
    const erased: string[] = [];
    for (const entry of state.entries) {
      // The original also deletes a finished Thing after 7 days. Eva keeps it where it is (#1410).
      if (mutations.deletionStage(entry.thing, 0, daysUntilErase, state.now) !== "hardDelete") continue;
      const fresh = this.read();
      const reference = { thingId: requireText(entry.thing.id), groupId: entry.thing.groupId };
      for (const dependant of mutations.dependantsWithoutDependencyOn(reference, fresh.things)) {
        const dependantEntry = this.find(fresh, requireText(dependant.id));
        this.writeThing(fresh, dependantEntry, mutations.dependenciesChange(dependant.dependencies, fresh.now));
      }
      if (fresh.session.activeThing === entry.thing.id)
        this.writeSession(fresh, mutations.setActiveThing(fresh.user, null, false, fresh.now));
      rmSync(join(this.options.vaultPath, entry.path), { force: true });
      erased.push(entry.path);
    }
    return erased;
  }

  /**
   * Writes [changes] into the file of [entry], with a real id, and renames it when the name changes. [newNeeds] join
   * the list once the file is known to be valid.
   */
  private writeThing(
    state: State,
    entry: ThingEntry,
    changes: StoredMap,
    newNeeds: readonly string[] = [],
  ): ThingEntry {
    if (Object.keys(changes).length === 0 && entry.storedId) return entry;
    const fields: StoredMap = { ...changes, ...(entry.storedId ? {} : { id: this.newId() }) };
    const newName = typeof changes["name"] === "string" ? changes["name"] : null;
    const path =
      newName === null ? entry.path : this.freePath(entry.path.split("/").slice(0, -1).join("/"), newName, entry.path);
    if ("name" in changes) fields["name"] = this.headerName(path, newName ?? entry.thing.name);
    const text = writeThingFields(this.readThingText(entry), fields, state.zone);
    this.checkReadable(state, path, text);
    this.addNeeds(newNeeds);
    if (path !== entry.path) this.moveFile(entry.path, path);
    this.write(path, text);
    if (!entry.storedId) this.pointDependantsToNewId(state, entry, requireText(fields["id"] as string | null));
    // By path: a copy with the same id elsewhere must never take the place of this file.
    // A new id alone changes nothing that a person sees.
    return Object.keys(changes).length === 0 ? this.findPath(path) : this.changed(path);
  }

  /** The Thing file at [path], read again, after a change that `onChange` hears of. */
  private changed(path: string): ThingEntry {
    const written = this.findPath(path);
    this.options.onChange?.(written);
    return written;
  }

  /**
   * The dependants of a file that just got its real id, pointed to it. A hand-written dependency can name the
   * provisional id that a list shows, and it must not point to nothing now.
   */
  private pointDependantsToNewId(before: State, entry: ThingEntry, id: string): void {
    const fresh = this.read();
    const oldReference = { thingId: requireText(entry.thing.id), groupId: entry.thing.groupId };
    const newReference = { thingId: id, groupId: this.find(fresh, id).thing.groupId };
    // The state before the write: the dependencies on the provisional id still find its group there.
    for (const dependant of mutations.dependantsPointedTo(oldReference, newReference, before.things, fresh.now)) {
      const dependantEntry = this.find(fresh, requireText(dependant.id));
      this.writeThing(fresh, dependantEntry, mutations.dependenciesChange(dependant.dependencies, fresh.now));
    }
  }

  /** The id of [entry], written into its file first when it has only a provisional one. */
  private storeId(state: State, entry: ThingEntry): string {
    if (entry.storedId) return requireText(entry.thing.id);
    return requireText(this.writeThing(state, entry, {}).thing.id);
  }

  /** Clears the active Thing when it is [entry], as the original does after a completion, rejection or delete. */
  private leaveActive(state: State, entry: ThingEntry): void {
    if (state.session.activeThing !== entry.thing.id) return;
    this.writeSession(state, mutations.setActiveThing(state.user, entry.thing, true, state.now));
  }

  private writeUnmet(state: State, names: readonly string[]): void {
    this.writeSession(state, mutations.unmetNeeds(new Map([[this.ownFolder, names]])));
  }

  private writeSession(state: State, changes: StoredMap): void {
    const path = `${this.ownFolder}/${sessionFileName}`;
    this.write(path, writeSessionFields(this.readOwnFile(sessionFileName), changes, state.zone));
    this.options.onSessionChange?.();
  }

  /** Adds each of [names] to the list of Needs, with no sentence yet. */
  private addNeeds(names: readonly string[]): void {
    if (names.length === 0) return;
    let text = this.readOwnFile(needsFileName);
    for (const name of names) text = withNeed(text, { name, sentence: "" });
    if (text !== null) this.writeNeedsText(text);
  }

  private writeNeedsText(text: string): void {
    this.write(`${this.ownFolder}/${needsFileName}`, text);
    this.options.onSessionChange?.();
  }

  /**
   * Moves a Thing file before Eva writes its new text. A move first, then a write, keeps one file also when only the
   * case of the name changes on a file system that ignores case.
   */
  private moveFile(from: string, to: string): void {
    mkdirSync(dirname(join(this.options.vaultPath, to)), { recursive: true });
    renameSync(join(this.options.vaultPath, from), join(this.options.vaultPath, to));
  }

  private sameFile(a: string, b: string): boolean {
    try {
      const first = statSync(join(this.options.vaultPath, a));
      const second = statSync(join(this.options.vaultPath, b));
      return first.ino === second.ino && first.dev === second.dev;
    } catch {
      return false;
    }
  }

  private write(path: string, text: string): void {
    writeFileAtomic(join(this.options.vaultPath, path), text);
  }

  /**
   * A path in [folder] for [name] that no other file holds: " (2)", " (3)" and so on when it is taken. The path of
   * [current] counts as free, also when only the case differs: a file system that ignores case sees one file.
   */
  private freePath(folder: string, name: string, current: string | null): string {
    if (name.trim() === "") throw new EvaError("thing_invalid", "A Thing needs a name: it is the name of its file.");
    const base = fileNameOf(name);
    // A file system that ignores case sees [current] under another case of its name: that path is free too.
    const same = (path: string): boolean => current !== null && this.sameFile(path, current);
    for (let count = 1; ; count++) {
      const fileName = count === 1 ? base : `${base} (${String(count)})`;
      const path = `${folder === "" ? "" : `${folder}/`}${fileName}${thingFileSuffix}`;
      if (path === current || !existsSync(join(this.options.vaultPath, path)) || same(path)) return path;
    }
  }

  /** The name for the header: none when the file name holds it as it is. */
  private headerName(path: string, name: string | null): string | null {
    return name === null || nameOfPath(path) === name ? null : name;
  }

  /** [id] when it is free and not provisional. Undefined gives undefined: the caller then makes a new id. */
  private givenId(state: State, id: string | undefined): string | undefined {
    if (id === undefined) return undefined;
    const clean = id.trim();
    if (clean === "" || clean.startsWith(provisionalIdPrefix))
      throw new EvaError("thing_invalid", `"${id}" cannot be the id of a Thing.`);
    if (state.entries.some(({ thing }) => thing.id === clean))
      throw new EvaError("thing_invalid", `A Thing with the id "${clean}" exists already.`);
    return clean;
  }

  private newId(): string {
    const id = this.options.newId?.() ?? crypto.randomUUID();
    if (id.startsWith(provisionalIdPrefix)) throw new Error("An id must not look like a provisional one.");
    return id;
  }
}

function requireText(value: string | null): string {
  if (value === null) throw new Error("The Thing has no id.");
  return value;
}
