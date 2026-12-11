/**
 * Removes the package caches of chat folders that no longer work (#1159). Each chat folder has its
 * own cache in Eva's folder (#1149), and a deleted clone leaves its cache behind.
 *
 * A cache can hold tens of thousands of files, so a synchronous delete would stop Eva for a while.
 * Eva moves each cache into a trash folder at once, then empties the trash in the background. A
 * turn that starts after the move makes a new, empty cache, and never writes into the trash.
 */
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync, type Dirent } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { chatCacheFolder } from "../shared/shell-wall-settings.ts";

/** A cache that no turn prepared for this long goes. A cache can hold hundreds of megabytes. */
const toolCacheMaxAgeMs = 30 * 24 * 60 * 60_000;

/** The folder of the caches that wait for their delete. The dot keeps it apart from the hex keys. */
const trashName = ".removing";

/** Moves the cache folder and deletes the script of one chat folder, such as a deleted clone. */
export function removeToolCache(cacheRoot: string, area: string): void {
  const folder = chatCacheFolder({ cacheRoot, area });
  if (folder !== null) moveToTrash(cacheRoot, folder);
}

/**
 * Moves each cache folder that no turn used for 30 days into the trash, and deletes its script.
 * Returns how many caches it removed. Each turn writes its script again, so the script's time is the
 * last use. The caches of `inUse` stay, whatever their age. The sweep is synchronous, so no turn
 * starts between the check and the move.
 */
export function sweepToolCaches(cacheRoot: string, now: Date, inUse: readonly string[]): number {
  let entries: Dirent[];
  try {
    entries = readdirSync(cacheRoot, { withFileTypes: true });
  } catch {
    return 0;
  }
  const kept = new Set(inUse.map((area) => chatCacheFolder({ cacheRoot, area })));
  const keys = new Set<string>();
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) keys.add(entry.name);
    else if (entry.isFile() && entry.name.endsWith(".sh")) keys.add(entry.name.slice(0, -".sh".length));
  }
  let removed = 0;
  for (const key of keys) {
    const folder = join(cacheRoot, key);
    if (kept.has(folder)) continue;
    // A script with no folder, or a folder with no script, still counts by its own time.
    const lastUse = modifiedAt(`${folder}.sh`) ?? modifiedAt(folder);
    if (lastUse === null || now.getTime() - lastUse <= toolCacheMaxAgeMs) continue;
    if (moveToTrash(cacheRoot, folder)) removed += 1;
  }
  return removed;
}

/** The running empty of each trash. Two deletes of one tree at once can fail on Windows. */
const emptying = new Map<string, Promise<void>>();

/**
 * Deletes the caches in the trash, also those that an earlier run of Eva left there. It waits for an
 * empty that runs. The trash folder itself stays, so a move into it never finds it gone.
 */
export function emptyToolCacheTrash(cacheRoot: string): Promise<void> {
  const next = (emptying.get(cacheRoot) ?? Promise.resolve()).then(() => emptyTrash(join(cacheRoot, trashName)));
  // A failed empty must not stop the next one.
  emptying.set(
    cacheRoot,
    next.catch(() => undefined),
  );
  return next;
}

async function emptyTrash(trash: string): Promise<void> {
  let names: string[];
  try {
    names = readdirSync(trash);
  } catch {
    return;
  }
  for (const name of names) {
    // Retries, because a virus scanner or an indexer on Windows can hold a file for a moment.
    await rm(join(trash, name), { recursive: true, force: true, maxRetries: 5 });
  }
}

/**
 * Moves a cache folder into the trash under a new name, then deletes its script. False when the move
 * fails, such as on Windows while a program holds a file inside: the next sweep tries again.
 */
function moveToTrash(cacheRoot: string, folder: string): boolean {
  try {
    if (modifiedAt(folder) !== null) {
      const trash = join(cacheRoot, trashName);
      mkdirSync(trash, { recursive: true });
      // A random name: the same cache can go twice before the trash is empty.
      renameSync(folder, join(trash, `${basename(folder)}-${randomUUID()}`));
    }
    rmSync(`${folder}.sh`, { force: true });
    return true;
  } catch {
    return false;
  }
}

/** The change time of a path, never through a link, or null when it is gone. */
function modifiedAt(path: string): number | null {
  try {
    return lstatSync(path).mtimeMs;
  } catch {
    return null;
  }
}
