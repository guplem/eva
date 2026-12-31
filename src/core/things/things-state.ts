import { join } from "node:path";
import type { Clock } from "../../shared/clock.ts";
import { EvaError } from "../../shared/errors.ts";
import { readTextTolerant } from "../../shared/files.ts";
import { readLifePlaces } from "../settings/life-places.ts";
import { NeedDefinition, ThingGroup } from "./engine/models.ts";
import { ThingSet } from "./engine/thing-set.ts";
import { ThingsUser } from "./engine/user.ts";
import { ZonedDate } from "./engine/zoned-date.ts";
import { canonicalNeedName, needsFileName, parseNeeds, type Need } from "./needs-file.ts";
import { parseSession, sessionFileName, type Session } from "./session-file.ts";
import { ownerFolders, scanThings, type BrokenThingFile, type ThingEntry, type ThingsOwner } from "./thing-scan.ts";

/** The Things, the Needs and the session of one owner, as the files hold them at one moment. */
export interface ThingsState {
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

export interface ThingsReaderOptions {
  readonly vaultPath: string;
  readonly owner: ThingsOwner;
  readonly clock: Clock;
  /** The person's IANA time zone. Every date that the engine gets is in it. */
  readonly timeZone: () => string;
  /** The folders whose subfolders are cases. Default: the case place of the life places setting. */
  readonly caseFolders?: (() => readonly string[]) | undefined;
}

/**
 * Owns every read of the Thing files, the Needs and the session of one owner, and joins them into one `ThingsState`.
 * It keeps nothing between two reads, so each read sees the files as they are now. It never writes.
 * Only `atOneMoment` shares one read, for the time of its call.
 */
export class ThingsReader {
  private readonly options: ThingsReaderOptions;
  /** The shared read of `atOneMoment`. Undefined outside it, and null until its first read. */
  private shared: ThingsState | null | undefined;

  constructor(options: ThingsReaderOptions) {
    this.options = options;
    this.shared = undefined;
  }

  /**
   * Runs [view], which only reads and does not wait, with one read of the files for all its reads. A scan of every
   * Thing takes a while, and the core does nothing else meanwhile. The view also shows one moment.
   */
  atOneMoment<T>(view: () => T): T {
    if (this.shared !== undefined) return view();
    this.shared = null;
    try {
      return view();
    } finally {
      this.shared = undefined;
    }
  }

  /** The folder of the owner's own files: the Needs, the session, and the Things with no project or case. */
  get ownFolder(): string {
    return ownerFolders[this.options.owner];
  }

  read(): ThingsState {
    if (this.shared === undefined) return this.readFiles();
    this.shared ??= this.readFiles();
    return this.shared;
  }

  private readFiles(): ThingsState {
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

  find(state: ThingsState, reference: string): ThingEntry {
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
  findPath(path: string): ThingEntry {
    return this.find(this.read(), path);
  }

  activeEntry(state: ThingsState): ThingEntry | null {
    const id = state.session.activeThing;
    return id === null ? null : (state.entries.find(({ thing }) => thing.id === id) ?? null);
  }

  readOwnFile(name: string): string | null {
    return readTextTolerant(join(this.options.vaultPath, this.ownFolder, name));
  }

  readNeeds(): Need[] {
    return parseNeeds(this.readOwnFile(needsFileName) ?? "");
  }

  /** The text of the file of [entry]. A file that Eva cannot read now is never written: that would lose its text. */
  readThingText(entry: ThingEntry): string {
    const text = readTextTolerant(join(this.options.vaultPath, entry.path));
    if (text === null) throw new EvaError("thing_not_found", `Eva cannot read the Thing file "${entry.path}" now.`);
    return text;
  }

  caseFolders(): readonly string[] {
    return this.options.caseFolders?.() ?? [readLifePlaces(this.options.vaultPath).cases];
  }
}

export function requireText(value: string | null): string {
  if (value === null) throw new Error("The Thing has no id.");
  return value;
}
