import { existsSync, lstatSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { thingFileSuffix } from "./thing-file.ts";
import { nameOfPath, ownerFolders, skipsFolder, type ThingsOwner } from "./thing-scan.ts";

/** A file name keeps at most this many characters of the name, so the path fits on Windows. */
const maxFileNameLength = 120;

const forbiddenInFileName = /[\\/:*?"<>|\p{Cc}]/gu;

/** Windows opens a device for these names, whatever the extension, so the data of such a file goes nowhere. */
const deviceName = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/iu;

/**
 * [name] as a file name: no character that a file system refuses, no dot or space at the end and no device name
 * (Windows). Windows and Linux share a vault, so the rules hold on both.
 */
export function fileNameOf(name: string): string {
  const safe = Array.from(name.replace(forbiddenInFileName, "-").trim())
    .slice(0, maxFileNameLength)
    .join("")
    .replace(/[. ]+$/u, "");
  if (safe === "") return "Thing";
  return deviceName.test(safe) ? `_${safe}` : safe;
}

/** True for a folder name that Windows refuses or treats as a device. */
const badFolderName = (part: string): boolean =>
  new RegExp(forbiddenInFileName.source, "u").test(part) || /[. ]$/u.test(part) || deviceName.test(part);

export interface ThingPathsOptions {
  readonly vaultPath: string;
  readonly owner: ThingsOwner;
}

/** The folders and the file names that a Thing of one owner may have. */
export class ThingPaths {
  private readonly options: ThingPathsOptions;

  constructor(options: ThingPathsOptions) {
    this.options = options;
  }

  /**
   * A folder from the vault root, in the owner's area: the person's Things are outside `.eva/`, Eva's inside. The
   * scan must find a Thing there, so the folder is no link and no folder that the scan skips.
   */
  cleanFolder(folder: string): string {
    const clean = this.diskCase(
      folder
        .trim()
        .replaceAll("\\", "/")
        .normalize("NFC")
        .replace(/^\/+|\/+$/gu, ""),
    );
    const parts = clean.split("/");
    const inEva = clean === ownerFolders.eva || clean.startsWith(`${ownerFolders.eva}/`);
    const prefixes = parts.map((_, index) => parts.slice(0, index + 1).join("/"));
    const refused =
      parts.some((part) => part === ".." || part === "." || part === "" || badFolderName(part)) ||
      (this.options.owner === "eva" ? !inEva : false) ||
      prefixes.some((prefix) => skipsFolder(prefix, this.options.owner) || this.isLink(prefix));
    if (refused)
      throw new EvaError("thing_invalid", `Eva cannot keep a Thing of this owner in the folder "${folder}".`);
    return clean;
  }

  /**
   * [folder] with each part that exists on the disk in the case that the disk gives it. On Windows, "life/things"
   * opens "Life/Things", and the scan reports the case of the disk.
   */
  private diskCase(folder: string): string {
    const parts: string[] = [];
    for (const part of folder.split("/")) {
      let names: string[] = [];
      try {
        names = readdirSync(join(this.options.vaultPath, ...parts));
      } catch {
        // A folder that does not exist yet keeps the case that the person gave.
      }
      const found =
        names.find((name) => name === part) ??
        names.find((name) => name.normalize("NFC").toLowerCase() === part.toLowerCase());
      parts.push(found ?? part);
    }
    return parts.join("/");
  }

  /** True when [path] exists and is not a real folder, such as a link that leads out of the vault. */
  private isLink(path: string): boolean {
    try {
      return !lstatSync(join(this.options.vaultPath, path)).isDirectory();
    } catch {
      return false;
    }
  }

  /**
   * A path in [folder] for [name] that no other file holds: " (2)", " (3)" and so on when it is taken. The path of
   * [current] counts as free, also when only the case differs: a file system that ignores case sees one file.
   */
  freePath(folder: string, name: string, current: string | null): string {
    if (name.trim() === "") throw new EvaError("thing_invalid", "A Thing needs a name: it is the name of its file.");
    const base = fileNameOf(name);
    // A file system that ignores case sees [current] under another case of its name: that path is free too.
    const same = (path: string): boolean => current !== null && this.sameFile(path, current);
    for (let count = 1; ; count++) {
      const fileName = count === 1 ? base : `${base} (${String(count)})`;
      const path = `${folder === "" ? "" : `${folder}/`}${fileName}${thingFileSuffix}`;
      if (path === current || !existsSync(join(this.options.vaultPath, path)) || same(path)) return path;
    }
  }

  private sameFile(a: string, b: string): boolean {
    try {
      const first = statSync(join(this.options.vaultPath, a));
      const second = statSync(join(this.options.vaultPath, b));
      return first.ino === second.ino && first.dev === second.dev;
    } catch {
      return false;
    }
  }

  /** The name for the header: none when the file name holds it as it is. */
  headerName(path: string, name: string | null): string | null {
    return name === null || nameOfPath(path) === name ? null : name;
  }
}
