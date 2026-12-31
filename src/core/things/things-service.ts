/**
 * Every operation on the Things, the Needs and the session of one owner (#1410). Each operation reads the files
 * again, so a change by hand is never hidden by a copy in memory. Each change goes through a mutation of the
 * engine, and each pick through its prioritization. Every operation is synchronous, so two front ends of one
 * instance never write at once.
 */
import type { Clock } from "../../shared/clock.ts";
import { EvaError } from "../../shared/errors.ts";
import { FrequencyData } from "./engine/models.ts";
import * as mutations from "./engine/mutations.ts";
import { frequencyKeys } from "./engine/mutations.ts";
import { getBest } from "./engine/prioritization.ts";
import { thingToMap, type StoredValue } from "./engine/stored.ts";
import { ThingSet } from "./engine/thing-set.ts";
import { duration, type Duration, type ZonedDate } from "./engine/zoned-date.ts";
import type { Need } from "./needs-file.ts";
import type { Session } from "./session-file.ts";
import { SessionWriter } from "./session-writer.ts";
import { readHeader, writeThingFields } from "./thing-file.ts";
import { ThingPaths } from "./thing-paths.ts";
import { groupOfPath, type BrokenThingFile, type ThingEntry, type ThingsOwner } from "./thing-scan.ts";
import { ThingWriter, type ThingChanges } from "./thing-writer.ts";
import {
  ThingsSession,
  type Pick,
  type PickOptions,
  type PickPreview,
  type SessionImport,
  type SessionSettings,
  type SessionView,
} from "./things-session.ts";
import { requireText, ThingsReader } from "./things-state.ts";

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

export interface NewThing {
  readonly name: string;
  /** The folder from the vault root. Default: `Life/Things` for the person, `.eva/Things` for Eva. */
  readonly folder?: string;
  readonly fields?: ThingChanges;
  /** The id of the new Thing. Default: a new UUID. An import keeps the id of its source (#1416). */
  readonly id?: string;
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

/**
 * Reads and writes the Thing files of one owner. `Things`, the front door for the front ends, uses it. It changes a
 * Thing itself, and passes each session operation to `ThingsSession`.
 */
export class ThingsService {
  private readonly options: ThingsServiceOptions;
  private readonly reader: ThingsReader;
  private readonly paths: ThingPaths;
  private readonly sessions: SessionWriter;
  private readonly writer: ThingWriter;
  private readonly currentSession: ThingsSession;

  constructor(options: ThingsServiceOptions) {
    const { vaultPath, owner, onChange, onSessionChange, newId } = options;
    this.options = options;
    this.reader = new ThingsReader(options);
    this.paths = new ThingPaths(options);
    this.sessions = new SessionWriter({ vaultPath, reader: this.reader, onSessionChange });
    const parts = { reader: this.reader, paths: this.paths, sessions: this.sessions };
    this.writer = new ThingWriter({ ...parts, vaultPath, newId, onChange });
    this.currentSession = new ThingsSession({ ...parts, owner, writer: this.writer });
  }

  /** Whose Things these are: the person's, or Eva's own work. */
  get owner(): ThingsOwner {
    return this.options.owner;
  }

  /** The folder of the owner's own files: the Needs, the session, and the Things with no project or case. */
  get ownFolder(): string {
    return this.reader.ownFolder;
  }

  list(options: ListOptions = {}): ThingList {
    const state = this.reader.read();
    const folder = options.folder === undefined ? null : this.paths.cleanFolder(options.folder);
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
    return this.reader.find(this.reader.read(), reference);
  }

  create(input: NewThing): ThingEntry {
    const state = this.writer.prepareWrite();
    const folder = this.paths.cleanFolder(input.folder ?? this.reader.ownFolder);
    const name = input.name.trim();
    const path = this.paths.freePath(folder, name, null);
    const created = mutations.create(groupOfPath(path, this.reader.caseFolders()), name, state.now);
    const known = this.writer.known(state, input.fields ?? {});
    const thing = created.copyWith({
      ...known.changes,
      id: this.writer.givenId(state, input.id) ?? this.writer.newId(),
    });
    this.writer.check(thing, known.state);
    const text = writeThingFields(
      null,
      { ...thingToMap(thing), name: this.paths.headerName(path, thing.name) },
      state.zone,
    );
    this.writer.checkReadable(state, path, text);
    this.sessions.addNeeds(known.newNeeds);
    this.writer.write(path, text);
    return this.writer.changed(path);
  }

  edit(reference: string, changes: ThingChanges): ThingEntry {
    const state = this.writer.prepareWrite();
    const known = this.writer.known(state, changes);
    const entry = this.reader.find(known.state, this.reader.find(state, reference).path);
    const edited = entry.thing.copyWith(known.changes);
    this.writer.check(edited, known.state);
    return this.writer.writeThing(known.state, entry, mutations.edit(entry.thing, edited, state.now), known.newNeeds);
  }

  complete(reference: string, at?: ZonedDate): ThingEntry {
    const state = this.writer.prepareWrite();
    const entry = this.reader.find(state, reference);
    const written = this.writer.writeThing(state, entry, mutations.complete(entry.thing, at ?? state.now, state.now));
    this.sessions.leaveActive(state, entry);
    return written;
  }

  /**
   * Completes the Thing for good (#1415): a Thing that repeats ends too. A Thing with a total of repetitions ends at
   * this completion. Any other ends with a finish date now. The Thing stays, finished, as the original keeps it.
   */
  completeForGood(reference: string): ThingEntry {
    const state = this.writer.prepareWrite();
    const entry = this.reader.find(state, reference);
    const completion = mutations.complete(entry.thing, state.now, state.now);
    const completed = entry.thing.copyWith({ completionDates: [...entry.thing.completionDates, state.now] });
    const ended =
      completed.repetitionsUnit === "total"
        ? completed.copyWith({ repetitions: Math.min(completed.repetitions, completed.completionDates.length) })
        : completed.copyWith({ finishDate: state.now });
    const written = this.writer.writeThing(state, entry, {
      ...completion,
      ...mutations.edit(completed, ended, state.now),
    });
    this.sessions.leaveActive(state, entry);
    return written;
  }

  /**
   * The first Thing that is ready now, in the order of the engine, or null (#1415). It is for Eva's own work, so
   * the session plays no part: no end, every Need met, no avoided folder and no minimum importance. [avoid] holds
   * the ids or paths to leave out. It writes nothing.
   */
  nextReady(options: { readonly avoid?: readonly string[] } = {}): ThingEntry | null {
    const state = this.reader.read();
    // A Thing to avoid can be gone, such as one that its run deleted: it is no error.
    const avoid = (options.avoid ?? []).flatMap((reference) => {
      try {
        return [this.reader.find(state, reference).thing];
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
    return best === null ? null : this.reader.find(state, requireText(best.id));
  }

  removeCompletion(reference: string, completionDate: ZonedDate): ThingEntry {
    const state = this.writer.prepareWrite();
    const entry = this.reader.find(state, reference);
    return this.writer.writeThing(state, entry, mutations.removeCompletion(entry.thing, completionDate, state.now));
  }

  /**
   * Rejects the Thing for now. [changes] are what the person says about it first, such as a Need that is not met
   * ("it rains"): they change the Thing, and the session as the original does (`rejectionChanges`).
   */
  reject(reference: string, changes: ThingChanges = {}): ThingEntry {
    const state = this.writer.prepareWrite();
    const known = this.writer.known(state, changes);
    const entry = this.reader.find(known.state, this.reader.find(state, reference).path);
    const edited = entry.thing.copyWith(known.changes);
    this.writer.check(edited, known.state);
    // A person who says that a Thing repeats too often did it recently, so the app records a completion.
    const frequencyChanged = frequencyKeys.some((key) => key in changes);
    const done =
      frequencyChanged &&
      mutations.rejectionFrequencyMeansDone(
        new FrequencyData(edited.repetitions, edited.repetitionsUnit, edited.wait, edited.waitUnit, edited.finishDate),
      ) &&
      !entry.thing.temporallyOrFullyFinished(state.now);
    const written = this.writer.writeThing(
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
    if (Object.keys(sessionChanges).length > 0) this.sessions.writeSession(state, sessionChanges);
    this.sessions.leaveActive(this.reader.read(), entry);
    return written;
  }

  delete(reference: string): ThingEntry {
    const state = this.writer.prepareWrite();
    const entry = this.reader.find(state, reference);
    const written = this.writer.writeThing(state, entry, mutations.softDeleteSwitch(entry.thing, state.now, true));
    this.sessions.leaveActive(state, entry);
    return written;
  }

  restore(reference: string): ThingEntry {
    const state = this.writer.prepareWrite();
    const entry = this.reader.find(state, reference);
    return this.writer.writeThing(state, entry, mutations.softDeleteSwitch(entry.thing, state.now, false));
  }

  /** Moves the file to [folder]. Its group follows the folder. A dependency names it by id, so nothing breaks. */
  move(reference: string, folder: string): ThingEntry {
    const state = this.writer.prepareWrite();
    const entry = this.reader.find(state, reference);
    const target = this.paths.cleanFolder(folder);
    const path = this.paths.freePath(target, requireText(entry.thing.name), entry.path);
    if (path === entry.path) return entry;
    this.writer.storeId(state, entry);
    const stored = this.reader.findPath(entry.path);
    const text = writeThingFields(
      this.reader.readThingText(stored),
      { name: this.paths.headerName(path, entry.thing.name) },
      state.zone,
    );
    this.writer.moveFile(entry.path, path);
    this.writer.write(path, text);
    return this.writer.changed(path);
  }

  /**
   * Erases each Thing 30 days after its deletion, as the original does, and removes the dependencies on it first.
   * It never deletes a finished Thing (#1410). It runs before each operation that writes. Returns the erased paths.
   */
  cleanUp(): string[] {
    return this.writer.eraseOld(this.reader.read());
  }

  /** The value of one key of outside data in the header of the Thing, such as `calendar`, or undefined. */
  headerData(reference: string, key: string): unknown {
    return this.header(reference)[key];
  }

  /** Every key of the header of the Thing, with one read of its file. */
  header(reference: string): Readonly<Record<string, unknown>> {
    return this.headerOf(this.reader.find(this.reader.read(), reference));
  }

  /** The header of an entry that the caller already has, so a list reads one file for each and scans no folder again. */
  headerOf(entry: ThingEntry): Readonly<Record<string, unknown>> {
    return readHeader(this.reader.readThingText(entry));
  }

  /**
   * Writes one key of outside data into the header, or removes it with null. It changes no field of the engine
   * and no `updateDate`: outside data is no change of the Thing. The file gets a real id first.
   */
  setHeaderData(reference: string, key: string, value: StoredValue): ThingEntry {
    const state = this.reader.read();
    const entry = this.reader.find(state, reference);
    if (key === "name" || key in thingToMap(entry.thing))
      throw new EvaError("thing_invalid", `"${key}" is a field of the Thing, not outside data.`);
    const id = this.writer.storeId(state, entry);
    const stored = this.reader.find(this.reader.read(), id);
    const text = writeThingFields(this.reader.readThingText(stored), { [key]: value }, state.zone);
    this.writer.checkReadable(state, stored.path, text);
    this.writer.write(stored.path, text);
    return this.reader.findPath(stored.path);
  }

  /** The Thing with a real id: a file with only a provisional one gets its id written first. */
  withStoredId(reference: string): ThingEntry {
    const state = this.reader.read();
    const entry = this.reader.find(state, reference);
    if (entry.storedId) return entry;
    const id = this.writer.storeId(state, entry);
    return this.reader.find(this.reader.read(), id);
  }

  /** Runs [view], which only reads and does not wait, with one read of the files for everything that it asks. */
  atOneMoment<T>(view: () => T): T {
    return this.reader.atOneMoment(view);
  }

  /** Every Thing, also a finished and a deleted one, with what a view of them needs. It never writes. */
  overview(): ThingsOverview {
    const state = this.reader.read();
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
  /** [folder] as the files and the session keep it, or a `thing_invalid` error for a folder that Eva refuses. */
  folderPath(folder: string): string {
    return this.paths.cleanFolder(folder);
  }

  needs(): readonly Need[] {
    return this.reader.readNeeds();
  }

  /** Adds a Need, or changes the sentence of the Need with this name. */
  saveNeed(name: string, sentence: string): readonly Need[] {
    return this.sessions.saveNeed(name, sentence);
  }

  /** Removes a Need from the list and from the unmet Needs. A Thing that names it no longer waits for it. */
  removeNeed(name: string): readonly Need[] {
    return this.sessions.removeNeed(name);
  }

  session(): SessionView {
    return this.currentSession.view();
  }

  /** Starts a session of [length] now. With no active Thing, Eva picks the first one. */
  startSession(length: Duration): Pick {
    return this.currentSession.startSession(length);
  }

  /** Ends the session. [clearActive] also clears the active Thing, which the person did not finish. */
  endSession(options: { readonly clearActive?: boolean } = {}): SessionView {
    return this.currentSession.endSession(options);
  }

  /** The Needs that the person does not meet now. A name that the list does not have joins the list. */
  setUnmetNeeds(names: readonly string[]): SessionView {
    return this.currentSession.setUnmetNeeds(names);
  }

  setSessionSettings(settings: SessionSettings): SessionView {
    return this.currentSession.setSessionSettings(settings);
  }

  /** Replaces the whole session with one that the outside app had (#1416). */
  importSession(input: SessionImport): SessionView {
    return this.currentSession.importSession(input);
  }

  /** Picks the active Thing. When nothing can be done, the active Thing stays as it is. */
  pickActive(options: PickOptions = {}): Pick {
    return this.currentSession.pickActive(options);
  }

  /** The Thing that `pickActive` would pick now, with the same options (#1413). It never writes. */
  previewPick(options: PickOptions = {}): PickPreview {
    return this.currentSession.previewPick(options);
  }

  /** Makes the Thing of [reference] the active Thing. Null clears it. */
  setActive(reference: string | null): SessionView {
    return this.currentSession.setActive(reference);
  }

  /** Every doable Thing, from best to worst. The time is [availableTime], else the time left in the session. */
  sorted(availableTime?: Duration): ThingEntry[] {
    return this.currentSession.sorted(availableTime);
  }
}
