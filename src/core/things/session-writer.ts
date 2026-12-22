import { join } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { writeFileAtomic } from "../../shared/files.ts";
import * as mutations from "./engine/mutations.ts";
import type { StoredMap } from "./engine/stored.ts";
import { findNeed, needsFileName, withNeed, withoutNeed, type Need } from "./needs-file.ts";
import { sessionFileName, writeSessionFields } from "./session-file.ts";
import type { ThingEntry } from "./thing-scan.ts";
import type { ThingsReader, ThingsState } from "./things-state.ts";

export interface SessionWriterOptions {
  readonly vaultPath: string;
  readonly reader: ThingsReader;
  /** Called after each write of the session file or of the list of Needs. */
  readonly onSessionChange?: (() => void) | undefined;
}

/**
 * Owns every write of the session file and of the list of Needs of one owner, and tells `onSessionChange` after each
 * one. `ThingsSession` holds the rules of the session.
 */
export class SessionWriter {
  private readonly options: SessionWriterOptions;
  private readonly reader: ThingsReader;

  constructor(options: SessionWriterOptions) {
    this.options = options;
    this.reader = options.reader;
  }

  /** Adds a Need, or changes the sentence of the Need with this name. */
  saveNeed(name: string, sentence: string): readonly Need[] {
    const clean = name.trim();
    if (clean === "" || /[\r\n:*]/u.test(clean) || /[\r\n]/u.test(sentence))
      throw new EvaError(
        "thing_invalid",
        "A Need needs a name of one line with no : or *, and a sentence of one line.",
      );
    const found = findNeed(this.reader.readNeeds(), clean);
    this.writeNeedsText(
      withNeed(this.reader.readOwnFile(needsFileName), { name: found?.name ?? clean, sentence: sentence.trim() }),
    );
    return this.reader.readNeeds();
  }

  /** Removes a Need from the list and from the unmet Needs. A Thing that names it no longer waits for it. */
  removeNeed(name: string): readonly Need[] {
    const state = this.reader.read();
    const found = findNeed(state.needs, name);
    if (found === undefined) return state.needs;
    this.writeNeedsText(withoutNeed(this.reader.readOwnFile(needsFileName) ?? "", found.name));
    const next = this.reader.readNeeds();
    if (state.session.unmetNeeds.includes(found.name))
      this.writeUnmet(
        state,
        state.session.unmetNeeds.filter((unmet) => unmet !== found.name),
      );
    return next;
  }

  /** [names] in the spelling of the list, once each, and the names that the list does not have yet. */
  spelledNeeds(names: readonly string[]): { readonly names: string[]; readonly newNeeds: string[] } {
    const needs = this.reader.readNeeds();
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

  /** Clears the active Thing when it is [entry], as the original does after a completion, rejection or delete. */
  leaveActive(state: ThingsState, entry: ThingEntry): void {
    if (state.session.activeThing !== entry.thing.id) return;
    this.writeSession(state, mutations.setActiveThing(state.user, entry.thing, true, state.now));
  }

  writeUnmet(state: ThingsState, names: readonly string[]): void {
    this.writeSession(state, mutations.unmetNeeds(new Map([[this.reader.ownFolder, names]])));
  }

  writeSession(state: ThingsState, changes: StoredMap): void {
    const path = `${this.reader.ownFolder}/${sessionFileName}`;
    this.write(path, writeSessionFields(this.reader.readOwnFile(sessionFileName), changes, state.zone));
    this.options.onSessionChange?.();
  }

  /** Adds each of [names] to the list of Needs, with no sentence yet. */
  addNeeds(names: readonly string[]): void {
    if (names.length === 0) return;
    let text = this.reader.readOwnFile(needsFileName);
    for (const name of names) text = withNeed(text, { name, sentence: "" });
    if (text !== null) this.writeNeedsText(text);
  }

  private writeNeedsText(text: string): void {
    this.write(`${this.reader.ownFolder}/${needsFileName}`, text);
    this.options.onSessionChange?.();
  }

  private write(path: string, text: string): void {
    writeFileAtomic(join(this.options.vaultPath, path), text);
  }
}
