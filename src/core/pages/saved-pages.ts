/**
 * Save and Remove of the pages of the chats (#1130). Save moves a page from a scratch folder, which
 * Eva empties after 7 days, to `.eva/pages/`, which the vault sync commits. It keeps the name that
 * `page-names.ts` gives, so `resolveShownPage` leads each old `[[show:]]` line to the saved file
 * with no rewrite. Neither action follows a link, and a refusal changes nothing on disk.
 */
import { lstatSync, mkdirSync, realpathSync, type Stats } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { writeFileAtomic } from "../../shared/files.ts";
import { containsSecretPattern } from "../../shared/redaction.ts";
import { errorCode, normalizedPath } from "../files/file-browser.ts";
import { readPage, resolveShownPage } from "./chat-pages.ts";
import { deletePageEntry, plainPageFile } from "./page-entries.ts";
import { entryOf, ownSavedEntryOf, pageExtensions, pageNameOf, savedPagesFolder, type PageName } from "./page-names.ts";
import {
  fileNameOf,
  pageHash,
  placeRecordOf,
  readPagePlace,
  saveFolderPlace,
  writePagePlace,
  type PagePlace,
} from "./page-places.ts";

/**
 * Saves the page that a marker path shows, and answers the vault path of the saved file. A page
 * that is saved already, or kept in a notes folder, stays where it is. A scratch page replaces an
 * older saved page of its name: the scratch file is the newest version, and the vault history keeps
 * the old one. Save refuses each page that Eva does not show, with the same reason: a page with a
 * secret would never reach the sync.
 *
 * `folder` is the folder that the person chose (#1379), from the vault root. With none, the page
 * goes where its older version is, or else to `.eva/pages/`: Pin saves so. A name has one saved
 * place, so a save in one place takes the copy or the record of the other away.
 */
export function savePage(vaultPath: string, requested: string, folder?: string, now = new Date()): string {
  const shown = resolveShownPage(vaultPath, requested);
  if (shown.state === "gone") throw new EvaError("file_not_found", shown.reason);
  if (shown.state !== "ready") throw new EvaError("file_not_writable", shown.reason);
  // Only a marker with the name of a page shows a temporary page, so a page with no name is kept already.
  const page = pageNameOf(vaultPath, requested);
  if (shown.kept !== "temporary" || page === null) return shown.relativePath;
  const root = realpathSync.native(vaultPath);
  // Save removes the scratch file afterwards. Through a link it would remove another page, which the person never saved.
  if (isLink(entryOf(root, requested)))
    throw new EvaError(
      "file_not_writable",
      `${requested} is a link, so Eva does not save it. Ask Eva to show the page itself.`,
    );
  // The scratch file that Save reads and then deletes: its literal path, reached through plain entries only.
  const scratch = plainPageFile(root, page.scratch);
  if (scratch === null)
    throw new EvaError("file_not_writable", `${page.scratch} is not a plain file, so Eva does not save it.`);
  const older = readPagePlace(root, page);
  // With no choice, the page stays with its older version, while Save may still replace that version.
  const chosen = folder ?? (older !== null && isOlderVersion(root, older) ? parentOf(older.path) : savedPagesFolder);
  if (normalizedPath(chosen).toLowerCase() !== savedPagesFolder)
    return saveInFolder({ vaultPath, root, requested, page, scratch, folder: chosen, older, now });
  const target = plainFolders(root, page.saved, true);
  if (
    entryAt(target) !== null &&
    (plainPageFile(root, page.saved) === null || !pageExtensions.has(extname(target).toLowerCase()))
  )
    throw new EvaError("file_not_writable", `${page.saved} is not a page, so Eva does not write over it.`);
  const bytes = readPage(scratch);
  // The file can change between the check and the read, so the bytes that go in pass the checks again.
  if (bytes === null || containsSecretPattern(bytes.toString("utf8")))
    throw new EvaError("file_not_writable", `${requested} changed while Eva saved it. Try again.`);
  try {
    // A rename of a whole file: a crash leaves no half page.
    writeFileAtomic(target, bytes);
  } catch (error) {
    throw new EvaError("file_not_writable", `Eva could not write ${page.saved}: ${writeProblem(error)}.`);
  }
  // The saved file answers the marker once the scratch file is gone.
  deletePageEntry(root, page.scratch);
  // The file in `.eva/pages/` answers before a record, so a failed delete leaves a record that nothing reads.
  dropPageEntry(root, placeRecordOf(page.saved));
  return page.saved;
}

interface FolderSave {
  readonly vaultPath: string;
  readonly root: string;
  readonly requested: string;
  readonly page: PageName;
  /** The scratch file, which passed the plain check. */
  readonly scratch: string;
  readonly folder: string;
  /** The record of the page, or null. Save replaces only the file that it names, while it is the older version. */
  readonly older: PagePlace | null;
  readonly now: Date;
}

/**
 * Saves a scratch page in a folder of the person, with the checks of the Files page, and writes
 * its record. Each check runs before the first write. The page keeps its file name. Save writes
 * over a file only when it is the older version of this page (`isOlderVersion`). Any other file
 * with the name is the person's own, and stays.
 */
function saveInFolder(save: FolderSave): string {
  const { root, page } = save;
  const place = saveFolderPlace(save.vaultPath, save.folder, fileNameOf(page));
  const existing = entryAt(place.target);
  if (existing !== null && !(place.entryPath === save.older?.path && isOlderVersion(root, save.older)))
    throw new EvaError(
      "file_not_writable",
      `${save.folder} has another file named ${fileNameOf(page)}, so Eva does not write over it. Pick another folder.`,
    );
  // A link or a folder at the saved side would answer the marker for ever, so Save stops before it writes.
  if (entryAt(join(root, page.saved)) !== null && plainPageFile(root, page.saved, "entry") === null)
    throw new EvaError("file_not_writable", `${page.saved} is not a page, so Eva does not replace it.`);
  const record = plainFolders(root, placeRecordOf(page.saved), true);
  if (entryAt(record) !== null && plainPageFile(root, placeRecordOf(page.saved)) === null)
    throw new EvaError(
      "file_not_writable",
      `${placeRecordOf(page.saved)} is not a plain file, so Eva does not use it.`,
    );
  const bytes = readPage(save.scratch);
  if (bytes === null || containsSecretPattern(bytes.toString("utf8")))
    throw new EvaError("file_not_writable", `${save.requested} changed while Eva saved it. Try again.`);
  try {
    writeFileAtomic(place.target, bytes);
    writePagePlace(record, place.entryPath, bytes, save.now);
  } catch (error) {
    throw new EvaError("file_not_writable", `Eva could not write ${place.entryPath}: ${writeProblem(error)}.`);
  }
  // The file in `.eva/pages/` answers before a record, so the older copy there goes first.
  dropPageEntry(root, page.saved);
  deletePageEntry(root, page.scratch);
  return place.entryPath;
}

/**
 * True while the file that a record names is the page as Save wrote it: a plain file with the bytes
 * of the record. An agent can write a record, and a record outlives a page that the person moved
 * away. A file that changed since the save, also by Eva's own edit, is no longer Save's to replace:
 * the vault history may not have it yet.
 */
function isOlderVersion(root: string, older: PagePlace): boolean {
  const file = older.sha256 === null ? null : plainPageFile(root, older.path);
  const bytes = file === null ? null : readPage(file);
  return bytes !== null && pageHash(bytes) === older.sha256;
}

/** Deletes a page entry that may not exist. */
function dropPageEntry(root: string, path: string): void {
  if (plainPageFile(root, path, "entry") !== null) deletePageEntry(root, path);
}

function parentOf(path: string): string {
  return path.split("/").slice(0, -1).join("/");
}

/**
 * Deletes a saved page in `.eva/pages/`, and answers its vault path. Every old marker of the page
 * then finds no file. It works whatever the page holds, such as a secret or more than 2 MB, so the
 * person can always remove a page that Eva does not show any more. A scratch page goes after 7
 * days, and a note goes on the Files page.
 */
export function removeSavedPage(vaultPath: string, requested: string): string {
  const saved = ownSavedEntryOf(vaultPath, requested) ?? pageNameOf(vaultPath, requested)?.saved ?? null;
  if (saved === null)
    throw new EvaError("file_not_writable", `${requested} is not a saved page, so Eva does not remove it here.`);
  const root = realpathSync.native(vaultPath);
  const existing = entryAt(plainFolders(root, saved, false));
  if (existing === null) throw new EvaError("file_not_found", `${saved} does not exist.`);
  if (existing.isDirectory()) throw new EvaError("file_not_writable", `${saved} is a folder, not a page.`);
  // A link here goes itself, never the file that it names.
  deletePageEntry(root, saved);
  // A record that a sync left beside the page would show the page again, from its folder.
  dropPageEntry(root, placeRecordOf(saved));
  return saved;
}

/**
 * The path of a saved page under the real vault root. Each folder from the root to the page must be
 * a plain folder: a link in its place could lead a write or a delete out of Eva's folder. The check
 * reads every level that exists before Eva makes one, so a refusal makes nothing. `make` makes the
 * missing folders; without it, a missing folder means that the page does not exist.
 */
function plainFolders(root: string, saved: string, make: boolean): string {
  const parts = saved.split("/");
  const name = parts.pop() ?? "";
  const levels = parts.map((_part, index) => join(root, ...parts.slice(0, index + 1)));
  const missing: string[] = [];
  for (const level of levels) {
    const entry = missing.length > 0 ? null : entryAt(level);
    if (entry === null) {
      missing.push(level);
      continue;
    }
    if (entry.isSymbolicLink() || !entry.isDirectory())
      throw new EvaError(
        "file_not_writable",
        `${relative(root, level)} is not a plain folder, so Eva does not touch the page.`,
      );
  }
  if (missing.length > 0 && !make) throw new EvaError("file_not_found", `${saved} does not exist.`);
  try {
    for (const level of missing) mkdirSync(level);
  } catch (error) {
    throw new EvaError("file_not_writable", `Eva could not make ${dirname(saved)}: ${writeProblem(error)}.`);
  }
  return join(root, ...parts, name);
}

function isLink(path: string | null): boolean {
  return path !== null && entryAt(path)?.isSymbolicLink() === true;
}

/** The entry at a path, not followed when it is a link, or null when nothing is there. */
function entryAt(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/** The cause of a failed write, so the person knows what to fix: a full disk (`ENOSPC`) is not a missing permission. */
const writeCauses: Readonly<Record<string, string>> = {
  EACCES: "Eva has no permission to write there",
  EPERM: "Eva has no permission to write there",
  ENOSPC: "the disk is full",
  EROFS: "the disk takes no writes",
};

export function writeProblem(error: unknown): string {
  const code = errorCode(error) ?? "unknown";
  return writeCauses[code] ?? `the file system answered ${code}`;
}
