/**
 * The place of a chat page that the person saved in a folder of their own (#1379). Save writes the
 * page there, and one small record beside the saved side of its name: `.eva/pages/<name>.json`.
 * The record leads each old `[[show:]]` line to the file. It lives in the vault, so each computer
 * finds the page, and one record per page means that two computers never write the same file.
 *
 * An agent can write any file of the vault, so a record is only a hint. This file checks its shape
 * and the text of its path. `resolveShownPage` then checks the file itself, as for each marker. No
 * record ever names a file to delete.
 */
import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { writeFileAtomic } from "../../shared/files.ts";
import { newEntryPlace, type NewEntryPlace } from "../files/file-browser.ts";
import { isScratchPath } from "../files/scratch-folders.ts";
import { plainPageFile } from "./page-entries.ts";
import { pageExtensions, pageNameOf, realRoot, savedPagesFolder, type PageName } from "./page-names.ts";

export const pagePlaceVersion = 1;

/** The JSON of a record. */
export interface StoredPagePlace {
  readonly version: typeof pagePlaceVersion;
  /** The vault path of the page, with `/`. */
  readonly path: string;
  /** The time of the save, so the newest folders show first on each computer. A file time does not survive a clone. */
  readonly savedAt: string;
}

export interface PagePlace {
  readonly path: string;
  /** Null for a record with no time that Eva can read. */
  readonly savedAt: string | null;
}

/** A record holds one path, so a larger file is not a record. */
const maxRecordBytes = 4096;
/** Eva reads at most this many records for the recent folders, so a vault with many pages stays fast. */
const maxScannedRecords = 500;
/** The chooser shows this many recent folders, as the Recent card of the projects does. */
export const recentPlaceCount = 5;

/** The vault path of the record of a saved name, such as `.eva/pages/chart.html.json`. */
export function placeRecordOf(saved: string): string {
  return `${saved}.json`;
}

/** The file name of a page: the last part of its name. A page in a chosen folder keeps it. */
export function fileNameOf(page: PageName): string {
  return page.name.split("/").at(-1) ?? page.name;
}

/**
 * The place that the record of a page names, or null for no record and for a record that Eva does
 * not accept. The path must be plain text from the vault root, outside Eva's own folders, and it
 * must name an HTML file with the file name of the page. So a record never shows another note.
 */
export function readPagePlace(root: string, page: PageName): PagePlace | null {
  const place = readRecord(root, placeRecordOf(page.saved));
  if (place === null) return null;
  return place.path.split("/").at(-1) === fileNameOf(page) ? place : null;
}

function readRecord(root: string, recordPath: string): PagePlace | null {
  const file = plainPageFile(root, recordPath);
  if (file === null) return null;
  let value: unknown;
  try {
    if (lstatSync(file).size > maxRecordBytes) return null;
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { version, path, savedAt } = value as Record<string, unknown>;
  if (version !== pagePlaceVersion || typeof path !== "string" || !isPlacePath(path)) return null;
  return { path, savedAt: typeof savedAt === "string" && !Number.isNaN(Date.parse(savedAt)) ? savedAt : null };
}

/** True for a path that a record may hold: its text alone, before any look at the disk. */
function isPlacePath(path: string): boolean {
  // Windows reads `\` as `/` and a colon as a file stream, which the checks of the parts would not see.
  if (path.includes("\\") || path.includes(":") || path.startsWith("/")) return false;
  const parts = path.split("/");
  if (parts.length < 2 || parts.some((part) => part === "" || part === "." || part === ".." || /[. ]$/.test(part)))
    return false;
  if ((parts[0] ?? "").toLowerCase() === ".eva" || isScratchPath(path)) return false;
  return pageExtensions.has(extname(path).toLowerCase());
}

/** Writes the record of a page. The caller checked each folder of `.eva/pages/` first. */
export function writePagePlace(target: string, path: string, now: Date): void {
  const stored: StoredPagePlace = { version: pagePlaceVersion, path, savedAt: now.toISOString() };
  writeFileAtomic(target, `${JSON.stringify(stored, null, 2)}\n`);
}

/** A folder that the chooser of Save suggests. */
export interface SuggestedPlace {
  /** The folder, from the vault root, with `/`. */
  readonly path: string;
  /** The title of a project, for its folder. */
  readonly title?: string;
}

/** The folders that the chooser of Save suggests for one page. `.eva/pages` is always a choice, so it is not here. */
export interface PagePlaces {
  /** The folder of the older version of this page, or null. Save starts there. */
  readonly current: string | null;
  /** The folder of the project of the chat, or null. */
  readonly project: SuggestedPlace | null;
  /** The folders of the last saves, newest first. */
  readonly recent: readonly string[];
  /** The favorite folders of the Files page, in the person's order. */
  readonly favorites: readonly SuggestedPlace[];
}

/**
 * The suggestions of the chooser. Eva keeps no list of recent folders: the records name them. Each
 * folder passes the checks of Save now, so the chooser offers no folder that Save would refuse.
 */
export function pagePlaces(
  vaultPath: string,
  requested: string,
  project: SuggestedPlace | null,
  favorites: readonly SuggestedPlace[],
): PagePlaces {
  const root = realRoot(vaultPath);
  if (root === null) return { current: null, project: null, recent: [], favorites: [] };
  const page = pageNameOf(vaultPath, requested);
  const own = page === null ? null : readPagePlace(root, page);
  const usable = (folder: string): boolean => isSaveFolder(vaultPath, folder);
  const current = own === null ? null : folderOf(own.path);
  return {
    current: current !== null && usable(current) ? current : null,
    project: project !== null && usable(project.path) ? project : null,
    recent: recentFolders(root).filter(usable).slice(0, recentPlaceCount),
    favorites: favorites.filter((favorite) => usable(favorite.path)),
  };
}

function folderOf(path: string): string {
  return path.split("/").slice(0, -1).join("/");
}

/** True for a folder that Save can write a page in now. */
function isSaveFolder(vaultPath: string, folder: string): boolean {
  try {
    saveFolderPlace(vaultPath, folder, "page.html");
    return true;
  } catch {
    return false;
  }
}

/**
 * The place of a page named `name` in a folder that the person chose, after the checks of the Files
 * page. The vault root is no choice: a page belongs in a folder. Eva empties the old `Scratch/`
 * folder each week, so it keeps nothing.
 */
export function saveFolderPlace(vaultPath: string, folder: string, name: string): NewEntryPlace {
  const place = newEntryPlace(vaultPath, folder, name);
  if (!place.entryPath.includes("/"))
    throw new EvaError("file_not_writable", "Pick a folder for the page. Eva saves no page at the top of the vault.");
  if (isScratchPath(place.entryPath))
    throw new EvaError("file_not_writable", "Eva empties this folder each week, so she saves no page in it.");
  let isFolder: boolean;
  try {
    isFolder = statSync(place.resolved).isDirectory();
  } catch {
    throw place.notFound;
  }
  if (!isFolder) throw new EvaError("file_not_writable", "Pick a folder for the page.");
  return place;
}

/** The folders of the records, newest save first, each once. A record with no time comes last. */
function recentFolders(root: string): string[] {
  const places: PagePlace[] = [];
  const budget = { left: maxScannedRecords };
  const walk = (folder: string): void => {
    let names: string[];
    try {
      names = readdirSync(join(root, ...folder.split("/"))).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (budget.left <= 0) return;
      const path = `${folder}/${name}`;
      if (name.toLowerCase().endsWith(".json")) {
        budget.left -= 1;
        const place = readRecord(root, path);
        if (place !== null) places.push(place);
      } else if (isPlainFolder(join(root, ...path.split("/")))) walk(path);
    }
  };
  walk(savedPagesFolder);
  // `sort` keeps the order of equal times, so the list is the same on each read.
  places.sort((first, second) => timeOf(second) - timeOf(first));
  return [...new Set(places.map((place) => folderOf(place.path)))];
}

function timeOf(place: PagePlace): number {
  return place.savedAt === null ? 0 : Date.parse(place.savedAt);
}

function isPlainFolder(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}
