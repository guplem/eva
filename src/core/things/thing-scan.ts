/**
 * Finds the `.thing.md` files of an owner and reads each one. A broken file never stops the others: the scan lists
 * it with the reason, for the person to fix. A scan never writes.
 */
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readBounded } from "../files/bounded-reading.ts";
import type { Thing } from "./engine/thing.ts";
import { headerId, provisionalIdPrefix, readHeader, readThingFile, thingFileSuffix } from "./thing-file.ts";

/** Whose Things: the person's, in the whole vault, or Eva's own, in `.eva/Things/` (#1410). */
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
  /**
   * Sorted by name inside each folder, as the walk finds them. The engine's picks depend on the order, so it is
   * the same on every system.
   */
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

/**
 * The file names of the Things under [start], from the vault root, sorted. The names stay as the disk gives them:
 * a name in another Unicode form, such as one from macOS, must still open. [truncatedAt] is the first file left out.
 */
function thingPaths(
  vaultPath: string,
  start: string,
  owner: ThingsOwner,
): { readonly paths: string[]; readonly truncatedAt: string | null } {
  const paths: string[] = [];
  let truncatedAt: string | null = null;
  const walk = (relative: string): void => {
    let names: string[];
    try {
      names = readdirSync(join(vaultPath, relative));
    } catch {
      return;
    }
    for (const name of names.sort(compareText)) {
      if (truncatedAt !== null) return;
      const path = relative === "" ? name : `${relative}/${name}`;
      let stats;
      try {
        stats = lstatSync(join(vaultPath, path));
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        if (!skipsFolder(path, owner)) walk(path);
      } else if (stats.isFile() && name.endsWith(thingFileSuffix)) {
        if (paths.length >= maxThingFiles) truncatedAt = path;
        else paths.push(path);
      }
    }
  };
  walk(start);
  return { paths, truncatedAt };
}

/**
 * True for a folder that holds no Thing of [owner]: for the person, a folder whose name starts with a dot, such as
 * Eva's folder or git; for both, installed packages and the clones of a project.
 */
export function skipsFolder(path: string, owner: ThingsOwner): boolean {
  // Without case: Windows opens "Repos" as "repos".
  const name = (path.split("/").at(-1) ?? "").toLowerCase();
  if (owner === "person" && name.startsWith(".")) return true;
  if (name === "node_modules") return true;
  return /^projects\/[^/]+\/repos$/iu.test(path);
}

/** The group of the Thing at [path]: its project folder or case folder, else the folder that holds it (#1410). */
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

const copySuffix = / (?:\(\d+\)|copy(?: \d+)?|- copy(?: \(\d+\))?)$/iu;

/** True for a file name that a copy usually gets, such as `X (2).thing.md` or `X copy.thing.md`. */
const isCopyName = (path: string): boolean => copySuffix.test(nameOfPath(path));

export function scanThings(options: ScanOptions): ThingScan {
  const { vaultPath, owner } = options;
  const broken: BrokenThingFile[] = [];
  const files: FileText[] = [];
  const { paths, truncatedAt } = thingPaths(vaultPath, owner === "eva" ? ownerFolders.eva : "", owner);
  if (truncatedAt !== null)
    broken.push({
      path: truncatedAt,
      reason: `Eva reads at most ${maxThingFiles.toLocaleString("en-US")} Thing files: she leaves out this one and the files after it`,
    });
  for (const path of paths) {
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

  // Two files with one id: the copy gets a new id. A copy has a suffix such as " (2)" or " copy", else the longer
  // path. A copy of the same name in another folder can win: the person then sees the id move.
  const owners = new Map<string, string>();
  const byOriginal = (a: FileText, b: FileText): number =>
    Number(isCopyName(a.path)) - Number(isCopyName(b.path)) ||
    a.path.length - b.path.length ||
    compareText(a.path, b.path);
  for (const file of [...files].sort(byOriginal))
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
