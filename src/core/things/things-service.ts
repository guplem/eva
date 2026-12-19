/**
 * Every operation on the Things, the Needs and the session of one owner (#1410). Each operation reads the files
 * again, so a change by hand is never hidden by a copy in memory. Each change goes through a mutation of the
 * engine, and each pick through its prioritization. Every operation is synchronous, so two front ends of one
 * instance never write at once.
 */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { readTextTolerant, writeFileAtomic } from "../../shared/files.ts";
import type { Clock } from "../../shared/clock.ts";
import { readLifePlaces } from "../settings/life-places.ts";
import { NeedDefinition, ThingGroup, type GroupAvoidanceType } from "./engine/models.ts";
import * as mutations from "./engine/mutations.ts";
import { heldBackByUnmetNeeds, pickActiveThing } from "./engine/prioritization.ts";
import { thingToMap, type StoredMap } from "./engine/stored.ts";
import type { Thing } from "./engine/thing.ts";
import { type ThingFields } from "./engine/thing.ts";
import { ThingSet } from "./engine/thing-set.ts";
import { ThingsUser } from "./engine/user.ts";
import { ZonedDate, type Duration } from "./engine/zoned-date.ts";
import { canonicalNeedName, findNeed, needsFileName, needsText, parseNeeds, type Need } from "./needs-file.ts";
import { parseSession, sessionFileName, writeSessionFields, type Session } from "./session-file.ts";
import { provisionalIdPrefix, thingFileSuffix, writeThingFields } from "./thing-file.ts";
import {
  groupOfPath,
  nameOfPath,
  ownerFolders,
  scanThings,
  type BrokenThingFile,
  type ThingEntry,
  type ThingsOwner,
} from "./thing-scan.ts";

/** The original erases a deleted Thing after these days. */
const daysUntilErase = 30;
/** A file name keeps at most this many characters of the name, so the path fits on Windows. */
const maxFileNameLength = 120;

export interface ThingsServiceOptions {
  readonly vaultPath: string;
  readonly owner: ThingsOwner;
  readonly clock: Clock;
  /** The person's IANA time zone. Every date that the engine gets is in it. */
  readonly timeZone: () => string;
  /** The folders whose subfolders are cases. Default: the case place of the life places setting. */
  readonly caseFolders?: (() => readonly string[]) | undefined;
  readonly newId?: (() => string) | undefined;
}

export interface ThingList {
  readonly things: readonly ThingEntry[];
  readonly broken: readonly BrokenThingFile[];
}

export interface ListOptions {
  /** Also list the Things that are fully finished. Lists hide them by default (D9). */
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
}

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

export interface SessionSettings {
  readonly avoidedGroups?: readonly string[];
  readonly groupAvoidanceType?: GroupAvoidanceType;
  readonly minimumImportanceRequired?: number;
  readonly startSessionWithShortTask?: boolean;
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

/** [name] as a file name: no character that a file system refuses, and no dot or space at the end (Windows). */
export function fileNameOf(name: string): string {
  const safe = name
    .replace(forbiddenInFileName, "-")
    .trim()
    .slice(0, maxFileNameLength)
    .replace(/[. ]+$/u, "");
  return safe === "" ? "Thing" : safe;
}

export class ThingsService {
  private readonly options: ThingsServiceOptions;

  constructor(options: ThingsServiceOptions) {
    this.options = options;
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
        (folder === null || path.startsWith(`${folder}/`)),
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
    const thing = created.copyWith({ ...this.withKnownNeeds(state, input.fields ?? {}), id: this.newId() });
    this.check(thing, state);
    this.write(
      path,
      writeThingFields(null, { ...thingToMap(thing), name: this.headerName(path, thing.name) }, state.zone),
    );
    return this.find(this.read(), requireText(thing.id));
  }

  edit(reference: string, changes: ThingChanges): ThingEntry {
    const state = this.prepareWrite();
    const entry = this.find(state, reference);
    const edited = entry.thing.copyWith(this.withKnownNeeds(state, changes));
    this.check(edited, state);
    return this.writeThing(state, entry, mutations.edit(entry.thing, edited, state.now));
  }

  complete(reference: string, at?: ZonedDate): ThingEntry {
    const state = this.prepareWrite();
    const entry = this.find(state, reference);
    const written = this.writeThing(state, entry, mutations.complete(entry.thing, at ?? state.now, state.now));
    this.leaveActive(state, entry);
    return written;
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
    const entry = this.find(state, reference);
    const edited = entry.thing.copyWith(this.withKnownNeeds(state, changes));
    this.check(edited, state);
    const written = this.writeThing(state, entry, {
      ...mutations.edit(entry.thing, edited, state.now),
      ...mutations.reject(state.now),
    });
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
    const id = this.storeId(state, entry);
    const text = readTextTolerant(join(this.options.vaultPath, entry.path)) ?? "";
    this.write(path, writeThingFields(text, { name: this.headerName(path, entry.thing.name) }, state.zone));
    rmSync(join(this.options.vaultPath, entry.path), { force: true });
    return this.find(this.read(), id);
  }

  /**
   * Erases each Thing 30 days after its deletion, as the original does, and removes the dependencies on it first.
   * It never deletes a finished Thing (D9). It runs before each operation that writes. Returns the erased paths.
   */
  cleanUp(): string[] {
    return this.eraseOld(this.read());
  }

  needs(): readonly Need[] {
    return this.readNeeds();
  }

  /** Adds a Need, or changes the sentence of the Need with this name. */
  saveNeed(name: string, sentence: string): readonly Need[] {
    const clean = name.trim();
    if (clean === "" || clean.includes("\n")) throw new EvaError("thing_invalid", "A Need needs a name of one line.");
    const needs = this.readNeeds();
    const found = findNeed(needs, clean);
    const next =
      found === undefined
        ? [...needs, { name: clean, sentence: sentence.trim() }]
        : needs.map((need) => (need === found ? { name: need.name, sentence: sentence.trim() } : need));
    this.writeNeeds(next);
    return next;
  }

  /** Removes a Need from the list and from the unmet Needs. A Thing that names it no longer waits for it. */
  removeNeed(name: string): readonly Need[] {
    const state = this.read();
    const found = findNeed(state.needs, name);
    if (found === undefined) return state.needs;
    const next = state.needs.filter((need) => need !== found);
    this.writeNeeds(next);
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

  /** Starts a session of [length] now, and picks its first Thing: a short one when the person wants that. */
  startSession(length: Duration): Pick {
    const state = this.prepareWrite();
    this.writeSession(state, mutations.sessionDuration(length, state.now));
    return this.pickActive({ firstOfSession: true });
  }

  endSession(): SessionView {
    const state = this.prepareWrite();
    this.writeSession(state, {
      ...mutations.sessionDuration(0, state.now),
      ...mutations.setActiveThing(state.user, null, false, state.now),
    });
    return this.session();
  }

  /** The Needs that the person does not meet now. A name that the list does not have joins the list. */
  setUnmetNeeds(names: readonly string[]): SessionView {
    const state = this.read();
    const known = this.knownNeeds(state, names);
    this.writeUnmet(state, known);
    return this.session();
  }

  setSessionSettings(settings: SessionSettings): SessionView {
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
   * Picks the active Thing as the original does: the best Thing for the time left in the session, with every
   * setting of the session. [avoid] holds the ids or paths that the person does not want now. When nothing can be
   * done, the active Thing stays as it is.
   */
  pickActive(options: { readonly firstOfSession?: boolean; readonly avoid?: readonly string[] } = {}): Pick {
    const state = this.prepareWrite();
    const availableTime = state.user.getRemainingSessionTime(state.now);
    if (availableTime <= 0) return { active: null, reason: "noSessionTime", heldBack: 0 };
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
    if (picked === null) {
      const heldBack = heldBackByUnmetNeeds({
        user: state.user,
        allThings: state.things,
        groups: state.groups,
        date: state.now,
        availableTime,
        avoidSelecting,
      }).size;
      return { active: null, reason: "nothingToDo", heldBack };
    }
    const entry = this.find(state, requireText(picked.id));
    const id = this.storeId(state, entry);
    const fresh = this.read();
    const stored = this.find(fresh, id);
    this.writeSession(fresh, mutations.setActiveThing(fresh.user, stored.thing, false, fresh.now));
    return { active: stored, reason: "picked", heldBack: 0 };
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
      state.entries.find(({ thing }) => thing.id === clean) ?? state.entries.find(({ path }) => path === clean);
    if (found !== undefined) return found;
    const broken = state.broken.find(({ path }) => path === clean);
    throw new EvaError(
      "thing_not_found",
      broken === undefined
        ? `No Thing has the id or the path "${reference}".`
        : `The Thing file "${broken.path}" is not valid: ${broken.reason}.`,
    );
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

  private caseFolders(): readonly string[] {
    return this.options.caseFolders?.() ?? [readLifePlaces(this.options.vaultPath).cases];
  }

  // Checks.

  /** A folder from the vault root, in the owner's area: the person's Things are outside `.eva/`, Eva's inside. */
  private cleanFolder(folder: string): string {
    const clean = folder
      .trim()
      .replaceAll("\\", "/")
      .normalize("NFC")
      .replace(/^\/+|\/+$/gu, "");
    const parts = clean.split("/");
    const inEva = clean === ownerFolders.eva || clean.startsWith(`${ownerFolders.eva}/`);
    if (
      parts.some((part) => part === ".." || part === "." || part === "") ||
      /^[a-z]:/iu.test(clean) ||
      (this.options.owner === "eva" ? !inEva : parts.some((part) => part.startsWith(".")))
    ) {
      throw new EvaError("thing_invalid", `Eva cannot keep a Thing of this owner in the folder "${folder}".`);
    }
    return clean;
  }

  private check(thing: Thing, state: State): void {
    if (thing.name === null || thing.name.trim() === "")
      throw new EvaError("thing_invalid", "A Thing needs a name: it is the name of its file.");
    const others = [...state.things].filter((other) => other.id !== thing.id);
    const reason = thing.invalidReason([...others, thing]);
    if (reason !== null) throw new EvaError("thing_invalid", `The Thing is not valid: ${reason}.`);
  }

  /** [changes] with each Need in the spelling of the list. A Need that the list does not have joins it (D5). */
  private withKnownNeeds(state: State, changes: ThingChanges): ThingChanges {
    const fields: ThingChanges = Object.fromEntries(
      Object.entries(changes).filter(([key]) => !["id", "groupId", "creationId"].includes(key)),
    );
    return changes.needs === undefined ? fields : { ...fields, needs: this.knownNeeds(state, changes.needs) };
  }

  private knownNeeds(state: State, names: readonly string[]): string[] {
    const needs = [...this.readNeeds()];
    const result: string[] = [];
    for (const raw of names) {
      const name = raw.trim();
      if (name === "") continue;
      const found = findNeed(needs, name);
      if (found === undefined) needs.push({ name, sentence: "" });
      const spelled = found?.name ?? name;
      if (!result.includes(spelled)) result.push(spelled);
    }
    if (needs.length !== state.needs.length) this.writeNeeds(needs);
    return result;
  }

  // Writing.

  private prepareWrite(): State {
    const state = this.read();
    return this.eraseOld(state).length > 0 ? this.read() : state;
  }

  private eraseOld(state: State): string[] {
    const erased: string[] = [];
    for (const entry of state.entries) {
      // The original also deletes a finished Thing after 7 days. Eva keeps it where it is (D9).
      if (mutations.deletionStage(entry.thing, 0, daysUntilErase, state.now) !== "hardDelete") continue;
      if (!entry.storedId) continue;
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

  /** Writes [changes] into the file of [entry], with a real id, and renames it when the name changes. */
  private writeThing(state: State, entry: ThingEntry, changes: StoredMap): ThingEntry {
    const id = entry.storedId ? requireText(entry.thing.id) : this.newId();
    if (Object.keys(changes).length === 0 && entry.storedId) return entry;
    const text = readTextTolerant(join(this.options.vaultPath, entry.path)) ?? "";
    const fields: StoredMap = { ...changes, ...(entry.storedId ? {} : { id }) };
    const newName = typeof changes["name"] === "string" ? changes["name"] : null;
    const path =
      newName === null ? entry.path : this.freePath(entry.path.split("/").slice(0, -1).join("/"), newName, entry.path);
    if ("name" in changes) fields["name"] = this.headerName(path, newName ?? entry.thing.name);
    this.write(path, writeThingFields(text, fields, state.zone));
    if (path !== entry.path) rmSync(join(this.options.vaultPath, entry.path), { force: true });
    return this.find(this.read(), id);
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
  }

  private writeNeeds(needs: readonly Need[]): void {
    this.write(`${this.ownFolder}/${needsFileName}`, needsText(needs));
  }

  private write(path: string, text: string): void {
    writeFileAtomic(join(this.options.vaultPath, path), text);
  }

  /** A path in [folder] for [name] that no other file holds: " (2)", " (3)" and so on when it is taken. */
  private freePath(folder: string, name: string, current: string | null): string {
    if (name.trim() === "") throw new EvaError("thing_invalid", "A Thing needs a name: it is the name of its file.");
    const base = fileNameOf(name);
    for (let count = 1; ; count++) {
      const fileName = count === 1 ? base : `${base} (${String(count)})`;
      const path = `${folder === "" ? "" : `${folder}/`}${fileName}${thingFileSuffix}`;
      if (path === current || !existsSync(join(this.options.vaultPath, path))) return path;
    }
  }

  /** The name for the header: none when the file name holds it as it is. */
  private headerName(path: string, name: string | null): string | null {
    return name === null || nameOfPath(path) === name ? null : name;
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
