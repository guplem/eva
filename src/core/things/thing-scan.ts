/**
 * Finds the `.thing.md` files of an owner and reads each one. A broken file never stops the others: the scan lists
 * it with the reason, for the person to fix. A scan never writes.
 */
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readBounded } from "../files/bounded-reading.ts";
import type { Thing } from "./engine/thing.ts";
import { headerId, provisionalIdPrefix, readHeader, readThingFile, thingFileSuffix } from "./thing-file.ts";

/** Whose Things: the person's, in the whole vault, or Eva's own, in `.eva/Things/` (D13). */
export type ThingsOwner = "person" | "eva";

/** The folder of the Things with no project or case, and of the Needs and the session, of each owner. */
export const ownerFolders: Readonly<Record<ThingsOwner, string>> = { person: "Life/Things", eva: ".eva/Things" };

/** A Thing file reads at most this much. A description is short, and its notes sit beside it. */
export const maxThingFileBytes = 64 * 1024;
/** The scan reads at most this many files, so a huge vault never blocks the core for long. */
export const maxThingFiles = 5_000;

export interface ThingEntry {
  readonly thing: Thing;
  /** From the vault root, with forward slashes. */
  readonly path: string;
  /** False when the header has no id of its own: the id is then provisional, from the path. */
  readonly storedId: boolean;
}

export interface BrokenThingFile {
  readonly path: string;
  readonly reason: string;
}

export interface ThingScan {
  /** In the order of their paths. The engine's picks depend on the order, so it is the same on every system. */
  readonly entries: readonly ThingEntry[];
  readonly broken: readonly BrokenThingFile[];
}

export interface ScanOptions {
  readonly vaultPath: string;
  readonly owner: ThingsOwner;
  readonly zone: string;
  /** The folders whose subfolders are cases, from the vault root, such as `Life/Cases`. */
  readonly caseFolders: readonly string[];
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The file names of the Things under [start], from the vault root, sorted. */
function thingPaths(vaultPath: string, start: string, owner: ThingsOwner): string[] {
  const found: string[] = [];
  const walk = (relative: string): void => {
    let names: string[];
    try {
      names = readdirSync(join(vaultPath, relative)).map((name) => name.normalize("NFC"));
    } catch {
      return;
    }
    for (const name of names.sort(compareText)) {
      if (found.length >= maxThingFiles) return;
      const path = relative === "" ? name : `${relative}/${name}`;
      let stats;
      try {
        stats = lstatSync(join(vaultPath, path));
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        if (!skipsFolder(path, name, owner)) walk(path);
      } else if (stats.isFile() && name.endsWith(thingFileSuffix)) found.push(path);
    }
  };
  walk(start);
  return found;
}

/** Eva's folder, git, the clones of a project and installed packages hold no Thing of the person. */
function skipsFolder(path: string, name: string, owner: ThingsOwner): boolean {
  if (owner === "person" && name.startsWith(".")) return true;
  if (name === "node_modules") return true;
  return /^Projects\/[^/]+\/repos$/u.test(path);
}

/** The group of the Thing at [path]: its project folder or case folder, else the folder that holds it (D4). */
export function groupOfPath(path: string, caseFolders: readonly string[]): string {
  const parts = path.split("/");
  if (parts[0] === "Projects" && parts.length >= 3) return `Projects/${parts[1] ?? ""}`;
  for (const folder of caseFolders) {
    const prefix = `${folder.replace(/\/+$/u, "")}/`;
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length).split("/");
    if (rest.length >= 2) return `${prefix}${rest[0] ?? ""}`;
  }
  return parts.slice(0, -1).join("/");
}

/** The name of the Thing in the file at [path]. */
export function nameOfPath(path: string): string {
  const fileName = path.split("/").at(-1) ?? "";
  return fileName.slice(0, -thingFileSuffix.length);
}

interface FileText {
  readonly path: string;
  readonly text: string;
  readonly id: string | null;
}

export function scanThings(options: ScanOptions): ThingScan {
  const { vaultPath, owner } = options;
  const broken: BrokenThingFile[] = [];
  const files: FileText[] = [];
  for (const path of thingPaths(vaultPath, owner === "eva" ? ownerFolders.eva : "", owner)) {
    const read = readBounded(join(vaultPath, path), maxThingFileBytes);
    if (read === null) broken.push({ path, reason: "Eva cannot read the file, or it is encrypted" });
    else if (read.cut) broken.push({ path, reason: "the file is larger than 64 KiB" });
    else {
      let id: string | null = null;
      try {
        id = headerId(readHeader(read.text));
      } catch {
        // The full read below reports the reason.
      }
      files.push({ path, text: read.text, id });
    }
  }

  // Two files with one id: a copy such as `X (2).thing.md` has the longer path, so the original keeps the id.
  const owners = new Map<string, string>();
  for (const file of [...files].sort((a, b) => a.path.length - b.path.length || compareText(a.path, b.path)))
    if (file.id !== null && !owners.has(file.id)) owners.set(file.id, file.path);
  const groupById = new Map<string, string>();
  const ownId = (file: FileText): string | null =>
    file.id !== null && owners.get(file.id) === file.path ? file.id : null;
  for (const file of files)
    groupById.set(ownId(file) ?? provisionalIdPrefix + file.path, groupOfPath(file.path, options.caseFolders));

  const entries: ThingEntry[] = [];
  for (const file of files) {
    const id = ownId(file);
    try {
      const thing = readThingFile(file.text, {
        idTakenElsewhere: id === null && file.id !== null,
        name: nameOfPath(file.path),
        groupId: groupOfPath(file.path, options.caseFolders),
        zone: options.zone,
        provisionalId: provisionalIdPrefix + file.path,
        groupOf: (thingId) => groupById.get(thingId) ?? null,
      });
      entries.push({ thing, path: file.path, storedId: id !== null });
    } catch (error) {
      broken.push({ path: file.path, reason: (error as Error).message });
    }
  }
  broken.sort((a, b) => compareText(a.path, b.path));
  return { entries, broken };
}
