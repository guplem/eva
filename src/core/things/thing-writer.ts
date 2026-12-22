import { mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { writeFileAtomic } from "../../shared/files.ts";
import * as mutations from "./engine/mutations.ts";
import type { StoredMap } from "./engine/stored.ts";
import { Dependency, type Thing, type ThingFields } from "./engine/thing.ts";
import type { SessionWriter } from "./session-writer.ts";
import { provisionalIdPrefix, readThingFile, writeThingFields } from "./thing-file.ts";
import type { ThingPaths } from "./thing-paths.ts";
import { groupOfPath, maxThingFileBytes, nameOfPath, type ThingEntry } from "./thing-scan.ts";
import { requireText, type ThingsReader, type ThingsState } from "./things-state.ts";

/** The original erases a deleted Thing after these days. */
const daysUntilErase = 30;

/** The fields that a person sets on a Thing. The id and the group are not among them: the file holds them. */
export type ThingChanges = Partial<Omit<ThingFields, "id" | "groupId" | "creationId">>;

export interface ThingWriterOptions {
  readonly vaultPath: string;
  readonly reader: ThingsReader;
  readonly paths: ThingPaths;
  readonly sessions: SessionWriter;
  readonly newId?: (() => string) | undefined;
  /** Called after each write of a Thing by an operation, with the Thing as it is now on the disk. */
  readonly onChange?: ((entry: ThingEntry) => void) | undefined;
}

/**
 * Owns every change of a Thing file: the checks before a write, the new ids and the Things that depend on them, the
 * moves, and the erasure after 30 days. `SessionWriter` writes the session and the Needs.
 */
export class ThingWriter {
  private readonly options: ThingWriterOptions;
  private readonly reader: ThingsReader;
  private readonly paths: ThingPaths;
  private readonly sessions: SessionWriter;

  constructor(options: ThingWriterOptions) {
    this.options = options;
    this.reader = options.reader;
    this.paths = options.paths;
    this.sessions = options.sessions;
  }

  prepareWrite(): ThingsState {
    const state = this.reader.read();
    return this.eraseOld(state).length > 0 ? this.reader.read() : state;
  }

  eraseOld(state: ThingsState): string[] {
    const erased: string[] = [];
    for (const entry of state.entries) {
      // The original also deletes a finished Thing after 7 days. Eva keeps it where it is (#1410).
      if (mutations.deletionStage(entry.thing, 0, daysUntilErase, state.now) !== "hardDelete") continue;
      const fresh = this.reader.read();
      const reference = { thingId: requireText(entry.thing.id), groupId: entry.thing.groupId };
      for (const dependant of mutations.dependantsWithoutDependencyOn(reference, fresh.things)) {
        const dependantEntry = this.reader.find(fresh, requireText(dependant.id));
        this.writeThing(fresh, dependantEntry, mutations.dependenciesChange(dependant.dependencies, fresh.now));
      }
      if (fresh.session.activeThing === entry.thing.id)
        this.sessions.writeSession(fresh, mutations.setActiveThing(fresh.user, null, false, fresh.now));
      rmSync(join(this.options.vaultPath, entry.path), { force: true });
      erased.push(entry.path);
    }
    return erased;
  }

  check(thing: Thing, state: ThingsState): void {
    if (thing.name === null || thing.name.trim() === "")
      throw new EvaError("thing_invalid", "A Thing needs a name: it is the name of its file.");
    const others = [...state.things].filter((other) => other.id !== thing.id);
    const reason = thing.invalidReason([...others, thing]);
    if (reason !== null) throw new EvaError("thing_invalid", `The Thing is not valid: ${reason}.`);
  }

  /** Refuses [text] when the scan could not read it back, such as an importance of 5. Nothing is written then. */
  checkReadable(state: ThingsState, path: string, text: string): void {
    if (Buffer.byteLength(text, "utf-8") > maxThingFileBytes)
      throw new EvaError("thing_invalid", "The Thing is not valid: its file would be larger than 64 KiB.");
    const groupById = new Map(state.entries.map(({ thing }) => [thing.id, thing.groupId]));
    try {
      readThingFile(text, {
        name: nameOfPath(path),
        groupId: groupOfPath(path, this.reader.caseFolders()),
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
  known(
    state: ThingsState,
    changes: ThingChanges,
  ): { readonly changes: ThingChanges; readonly newNeeds: readonly string[]; readonly state: ThingsState } {
    let fields: ThingChanges = Object.fromEntries(
      Object.entries(changes).filter(([key]) => !["id", "groupId", "creationId"].includes(key)),
    );
    let current = state;
    if (changes.dependencies !== undefined) {
      const provisional = changes.dependencies.filter(({ thingId }) => thingId.startsWith(provisionalIdPrefix));
      const stored = new Map(
        provisional.map(({ thingId }) => [thingId, this.storeId(state, this.reader.find(state, thingId))]),
      );
      if (stored.size > 0) current = this.reader.read();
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
    const spelled = this.sessions.spelledNeeds(changes.needs);
    return { changes: { ...fields, needs: spelled.names }, newNeeds: spelled.newNeeds, state: current };
  }

  /**
   * Writes [changes] into the file of [entry], with a real id, and renames it when the name changes. [newNeeds] join
   * the list once the file is known to be valid.
   */
  writeThing(state: ThingsState, entry: ThingEntry, changes: StoredMap, newNeeds: readonly string[] = []): ThingEntry {
    if (Object.keys(changes).length === 0 && entry.storedId) return entry;
    const fields: StoredMap = { ...changes, ...(entry.storedId ? {} : { id: this.newId() }) };
    const newName = typeof changes["name"] === "string" ? changes["name"] : null;
    const path =
      newName === null
        ? entry.path
        : this.paths.freePath(entry.path.split("/").slice(0, -1).join("/"), newName, entry.path);
    if ("name" in changes) fields["name"] = this.paths.headerName(path, newName ?? entry.thing.name);
    const text = writeThingFields(this.reader.readThingText(entry), fields, state.zone);
    this.checkReadable(state, path, text);
    this.sessions.addNeeds(newNeeds);
    if (path !== entry.path) this.moveFile(entry.path, path);
    this.write(path, text);
    if (!entry.storedId) this.pointDependantsToNewId(state, entry, requireText(fields["id"] as string | null));
    // By path: a copy with the same id elsewhere must never take the place of this file.
    // A new id alone changes nothing that a person sees.
    return Object.keys(changes).length === 0 ? this.reader.findPath(path) : this.changed(path);
  }

  /** The Thing file at [path], read again, after a change that `onChange` hears of. */
  changed(path: string): ThingEntry {
    const written = this.reader.findPath(path);
    this.options.onChange?.(written);
    return written;
  }

  /**
   * The dependants of a file that just got its real id, pointed to it. A hand-written dependency can name the
   * provisional id that a list shows, and it must not point to nothing now.
   */
  private pointDependantsToNewId(before: ThingsState, entry: ThingEntry, id: string): void {
    const fresh = this.reader.read();
    const oldReference = { thingId: requireText(entry.thing.id), groupId: entry.thing.groupId };
    const newReference = { thingId: id, groupId: this.reader.find(fresh, id).thing.groupId };
    // The state before the write: the dependencies on the provisional id still find its group there.
    for (const dependant of mutations.dependantsPointedTo(oldReference, newReference, before.things, fresh.now)) {
      const dependantEntry = this.reader.find(fresh, requireText(dependant.id));
      this.writeThing(fresh, dependantEntry, mutations.dependenciesChange(dependant.dependencies, fresh.now));
    }
  }

  /** The id of [entry], written into its file first when it has only a provisional one. */
  storeId(state: ThingsState, entry: ThingEntry): string {
    if (entry.storedId) return requireText(entry.thing.id);
    return requireText(this.writeThing(state, entry, {}).thing.id);
  }

  /**
   * Moves a Thing file before Eva writes its new text. A move first, then a write, keeps one file also when only the
   * case of the name changes on a file system that ignores case.
   */
  moveFile(from: string, to: string): void {
    mkdirSync(dirname(join(this.options.vaultPath, to)), { recursive: true });
    renameSync(join(this.options.vaultPath, from), join(this.options.vaultPath, to));
  }

  write(path: string, text: string): void {
    writeFileAtomic(join(this.options.vaultPath, path), text);
  }

  /** [id] when it is free and not provisional. Undefined gives undefined: the caller then makes a new id. */
  givenId(state: ThingsState, id: string | undefined): string | undefined {
    if (id === undefined) return undefined;
    const clean = id.trim();
    if (clean === "" || clean.startsWith(provisionalIdPrefix))
      throw new EvaError("thing_invalid", `"${id}" cannot be the id of a Thing.`);
    if (state.entries.some(({ thing }) => thing.id === clean))
      throw new EvaError("thing_invalid", `A Thing with the id "${clean}" exists already.`);
    return clean;
  }

  newId(): string {
    const id = this.options.newId?.() ?? crypto.randomUUID();
    if (id.startsWith(provisionalIdPrefix)) throw new Error("An id must not look like a provisional one.");
    return id;
  }
}
