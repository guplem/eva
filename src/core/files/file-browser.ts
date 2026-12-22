/**
 * The file explorer of the web page (issue 253): it lists a vault folder, shows a text file, saves
 * the person's edit of one (issue 308), renames a file or a folder (issue 343), and creates,
 * deletes and duplicates one (#1117). Each path is resolved before the check, so neither `..` nor a
 * symbolic link can point out of the vault (lesson 72).
 */
import {
  chmodSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import { isInside } from "../../shared/path-area.ts";
import { bytesContainSecretPattern } from "../../shared/redaction.ts";
import { projectTitleOf } from "../projects/project-catalog.ts";
import { fileVersion, matchFileStyle } from "../projects/project-file.ts";
import { encryptActionEnd, fixedSecretPatterns, isNeverEncrypted, SecretMatcher } from "../vault/secret-files.ts";
import { encryptedState } from "../vault/vault-crypto.ts";
import { isCloneFolderFile, maxCommittedFileBytes, maxScannedFileBytes } from "../vault/vault-commit-rules.ts";
import { isScratchPath } from "./scratch-folders.ts";
import { isEncryptedOnDisk, isPlainSecretName, secretMatcherOf, type SecretPaths } from "./secret-paths.ts";

export interface FileEntry {
  readonly name: string;
  /** "other" is a link that leads out of the vault or nowhere, or a special file. It does not open. */
  readonly kind: "folder" | "file" | "other";
  /** Bytes, for a file only. */
  readonly size: number | null;
  /** The project title, for a project folder in `Projects/` only. The Files page can show it as the name. */
  readonly title?: string;
}

export type BrowsedPath =
  | { readonly kind: "folder"; readonly path: string; readonly entries: readonly FileEntry[] }
  | {
      readonly kind: "file";
      readonly path: string;
      readonly size: number;
      readonly text: string;
      /** The hash of the text on disk. A save names it, so a newer change is never lost. */
      readonly version: string;
      /** False when the redactor changed the text: a save would write its mark over the secret. */
      readonly editable: boolean;
    }
  | {
      readonly kind: "unreadable";
      readonly path: string;
      readonly size: number;
      readonly reason: string;
      /** False for a secrets file or a file that Eva may not read: the Download button cannot fetch it either. */
      readonly downloadable: boolean;
    }
  /** A file that Eva encrypted (#707). Only the device's unlock opens it, with the vault password. */
  | { readonly kind: "encrypted"; readonly path: string; readonly size: number };

/** A phone shows 1 MB of text slowly already, and a project file has the same limit. */
export const maxShownBytes = 1_000_000;
/** Git looks at the same amount to tell text from binary. */
const sniffBytes = 8_000;
/** Git data is not for people to read, and can hold a remote's token. */
const hiddenName = ".git";
/** Windows has no such flag, and no named pipe in a folder either. */
export const noWait: number = (constants as Partial<typeof constants>).O_NONBLOCK ?? 0;

/**
 * Lists the folder or shows the file at `requested`, a forward-slash path from the vault root.
 * The empty path is the root. Throws `file_not_found` for a path that is missing or leaves the vault.
 */
export function browseVault(vaultPath: string, requested: string, redact: (text: string) => string): BrowsedPath {
  const { root, path, resolved, notFound } = resolveInVault(vaultPath, requested);
  try {
    if (statSync(resolved).isDirectory()) return { kind: "folder", path, entries: listFolder(root, resolved) };
    return shownFile(path, readFile(resolved, notFound, isSecretPath(root, path, resolved)), redact);
  } catch (error) {
    if (error instanceof EvaError) throw error;
    if (errorCode(error) === "ENOENT") throw notFound;
    return { kind: "unreadable", path, size: 0, reason: "Eva has no permission to open this.", downloadable: false };
  }
}

/**
 * The paths of `requested` that the Files page opens, each as asked. A chat links a path by its
 * shape alone, so the web page drops the link of a path that is missing (#932).
 */
export function existingVaultPaths(vaultPath: string, requested: readonly string[]): string[] {
  return requested.filter((path) => {
    try {
      resolveInVault(vaultPath, path);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * Replaces the text of the file at `requested` with `edited`, with the line endings of the file
 * on disk. It never creates a file. Throws `file_changed` when the file is no longer at `version`,
 * and `file_not_writable` for a file that the page cannot edit. The idle sweep commits the change.
 */
export function saveVaultFile(
  vaultPath: string,
  requested: string,
  version: string,
  edited: string,
  redact: (text: string) => string,
): BrowsedPath {
  const { root, path, resolved, notFound } = resolveInVault(vaultPath, requested);
  try {
    if (statSync(resolved).isDirectory()) throw notWritable("A folder has no text to save.");
    const secret = isSecretPath(root, path, resolved);
    const before = readFile(resolved, notFound, secret);
    if (before.kind === "unreadable") throw notWritable(before.reason);
    if (before.kind === "encrypted") throw notWritable("This file is encrypted. Unlock it to change it.");
    if (redact(before.text) !== before.text) throw notWritable(readOnlyReason);
    if (fileVersion(before.text) !== version)
      throw new EvaError("file_changed", "The file changed since you opened it. Load it again, then redo your change.");
    const text = matchFileStyle(edited, before.text);
    // The idle sweep would commit and push it, and a secret never goes in the vault.
    if (redact(text) !== text) throw notWritable("The text holds a secret, such as a token, so Eva does not save it.");
    if (Buffer.byteLength(text) > maxShownBytes)
      throw notWritable("The text is larger than 1 MB, so Eva does not save it.");
    if (text !== before.text) replaceText(resolved, text, before.stats);
    return shownFile(path, readFile(resolved, notFound, secret), redact);
  } catch (error) {
    if (error instanceof EvaError) throw error;
    if (errorCode(error) === "ENOENT") throw notFound;
    throw notWritable("Eva has no permission to change this.");
  }
}

const readOnlyReason = "Eva hid a secret in this file, so she does not save it from the page.";

/**
 * Gives the file or folder at `requested` the new `name` in the same folder, and answers its new
 * path. A link gets the new name, never its target. Throws `file_not_writable` for a name that is
 * taken or not allowed, and for an entry of the vault layout. The idle sweep commits the change.
 */
export function renameVaultEntry(vaultPath: string, requested: string, name: string): string {
  const { root, path, notFound } = resolveInVault(vaultPath, requested);
  if (path === "") throw notWritable("The vault folder keeps its name.");
  const parts = path.split("/");
  const oldName = parts.pop() ?? "";
  if (oldName === "..") throw notFound;
  const nameProblem = problemOfName(name);
  if (nameProblem !== null) throw notWritable(nameProblem);
  const folder = resolveInVault(vaultPath, parts.join("/")).resolved;
  const folderParts = relative(root, folder)
    .split(sep)
    .filter((part) => part !== "");
  if (isLayoutEntry([...folderParts, oldName]) || isLayoutEntry([...folderParts, name]))
    throw notWritable("Eva finds her settings and projects by this name, so it stays.");
  const matcher = secretMatcherOf(root);
  const toVault = (each: string): string => [...folderParts, each].join("/");
  const source = join(folder, oldName);
  // An encrypted file may take a `.eva-secret` name. No removal ever frees that pattern (#1108).
  // The file keeps its old path sealed inside. Under another secret name, it could stop a removal.
  const toEncryptedName =
    new SecretMatcher(fixedSecretPatterns).matches(toVault(name)) &&
    isPlainFileEntry(source) &&
    isEncryptedOnDisk(source);
  // A new name could take a secret out of the list, and so out of its encryption (#707).
  if (
    !toEncryptedName &&
    (matcher.matches(toVault(oldName)) || matcher.matches(toVault(name)) || isEncryptedOnDisk(source))
  )
    throw notWritable("A secret file stays out of reach of the page, so Eva does not rename it.");
  const newPath = [...parts, name].join("/");
  if (name === oldName) return newPath;
  const target = join(folder, name);
  try {
    // A file system that ignores case finds the entry itself at a name that changes only the case.
    if (existsAt(target) && !sameEntry(source, target))
      throw notWritable(`${name} is in this folder already. Pick another name.`);
    renameSync(source, target);
  } catch (error) {
    if (error instanceof EvaError) throw error;
    if (errorCode(error) === "ENOENT") throw notFound;
    throw notWritable("Eva has no permission to rename this.");
  }
  return newPath;
}

/** The folder of a vault entry, its real path, and the entry's name in it. A link stays the link. */
interface PlacedEntry {
  readonly root: string;
  readonly folder: string;
  readonly folderParts: readonly string[];
  readonly name: string;
  readonly source: string;
}

function placeEntry(vaultPath: string, requested: string, action: string): PlacedEntry {
  const { root, path, notFound } = resolveInVault(vaultPath, requested);
  if (path === "") throw notWritable(`Eva does not ${action} the vault folder.`);
  // Windows drops a dot or a space at the end of a name, so `Projects.` would name `Projects`.
  // This also catches a `..` part.
  if (path.split("/").some((part) => /[. ]$/.test(part))) throw notFound;
  const parts = path.split("/");
  const name = parts.pop() ?? "";
  const folder = resolveInVault(vaultPath, parts.join("/")).resolved;
  const folderParts = relative(root, folder)
    .split(sep)
    .filter((part) => part !== "");
  const entryPath = [...folderParts, name].join("/");
  // The vault ignores the clones, so no commit keeps their work. Eva owns `.eva/` and its scratch files.
  if (isCloneFolderFile(entryPath) || entryPath.toLowerCase().startsWith(".eva/"))
    throw notWritable(`Eva keeps this file out of reach of the page, so she does not ${action} it.`);
  return { root, folder, folderParts, name, source: join(folder, name) };
}

/**
 * Makes an empty file or folder named `name` in the folder at `requested`, and answers its path.
 * Throws `file_not_writable` for a name that is taken or not allowed, a secret name and an entry of
 * the vault layout. The idle sweep commits a new file. Git keeps no empty folder.
 */
export function createVaultEntry(vaultPath: string, requested: string, name: string, kind: "file" | "folder"): string {
  const { resolved, notFound, target, entryPath } = newEntryPlace(vaultPath, requested, name);
  try {
    if (!statSync(resolved).isDirectory()) throw notWritable("Pick a folder for the new entry.");
    if (existsAt(target)) throw notWritable(`${name} is in this folder already. Pick another name.`);
    // "wx" never opens an entry that another program made at this name meanwhile.
    if (kind === "folder") mkdirSync(target);
    else writeFileSync(target, "", { flag: "wx" });
  } catch (error) {
    if (error instanceof EvaError) throw error;
    if (errorCode(error) === "ENOENT") throw notFound;
    if (errorCode(error) === "EEXIST") throw notWritable(`${name} is in this folder already. Pick another name.`);
    throw notWritable("Eva has no permission to write here.");
  }
  return entryPath;
}

/** Where a new entry goes: the real folder, the real path of the entry, and its path from the vault root. */
export interface NewEntryPlace {
  readonly root: string;
  readonly resolved: string;
  readonly target: string;
  readonly entryPath: string;
  readonly notFound: EvaError;
}

/**
 * The place of a new entry named `name` in the folder at `requested`, after the checks of the Files
 * page. It reads the disk and writes nothing, so Save of a chat page uses the same rules (#1379).
 * Throws `file_not_found` for a folder outside the vault or in git data, and `file_not_writable`
 * for a name that is not allowed, a secret name, a clone, `.eva/` and an entry of the vault layout.
 */
export function newEntryPlace(vaultPath: string, requested: string, name: string): NewEntryPlace {
  const { root, path, resolved, notFound } = resolveInVault(vaultPath, requested);
  // Windows drops a dot or a space at the end of a name, so `Projects.` would name `Projects`.
  if (path.split("/").some((part) => /[. ]$/.test(part))) throw notFound;
  const nameProblem = problemOfName(name);
  if (nameProblem !== null) throw notWritable(nameProblem);
  const folderParts = relative(root, resolved)
    .split(sep)
    .filter((part) => part !== "");
  const parts = [...folderParts, name];
  const entryPath = parts.join("/");
  if (isLayoutEntry(parts)) throw notWritable("Eva makes her projects herself, so pick another folder or name.");
  // A clone has its own remote, and Eva owns `.eva/`, as for Delete and Duplicate.
  if (isCloneFolderFile(entryPath) || entryPath.toLowerCase().startsWith(".eva/"))
    throw notWritable("Eva keeps this folder out of reach of the page, so she makes nothing in it.");
  if (secretMatcherOf(root).matches(entryPath))
    throw notWritable("A secret file stays out of reach of the page, so Eva does not make it.");
  return { root, resolved, target: join(resolved, name), entryPath, notFound };
}

/** A folder this large takes long to check, and a delete of it is rarely what the person wants. */
const maxDeletedEntries = 20_000;
/** The most bytes that one delete reads to look for tokens, so a large folder cannot hold the core long. */
const maxDeleteScanBytes = 200 * 1024 * 1024;
/** Duplicate reads the whole file into memory, so it stops at the size that Eva sends. */
const maxCopiedBytes = 50 * 1024 * 1024;

/**
 * Deletes the file or folder at `requested`, with all that a folder holds. A link goes, never its
 * target. The vault's git history keeps each committed file. So Eva refuses what no commit keeps:
 * a secret file that waits for its encryption, a file that holds a token, a repository inside a
 * folder, a clone and `.eva/`. The idle sweep commits the change.
 */
export function deleteVaultEntry(vaultPath: string, requested: string): void {
  const { root, folderParts, name, source } = placeEntry(vaultPath, requested, "delete");
  if (isLayoutEntry([...folderParts, name]))
    throw notWritable("Eva finds her settings and projects by this name, so it stays.");
  const matcher = secretMatcherOf(root);
  if (matcher.matches([...folderParts, name].join("/")) || isEncryptedOnDisk(source))
    throw notWritable("A secret file stays out of reach of the page, so Eva does not delete it.");
  try {
    const stats = lstatSync(source);
    if (stats.isSymbolicLink()) {
      removeLink(source);
      return;
    }
    const budget = { left: maxDeleteScanBytes };
    const why = stats.isFile() ? whyNotCommitted(source, budget) : null;
    if (why !== null) throw notWritable(`This file ${why}. Eva does not delete it.`);
    if (stats.isDirectory()) checkFolderDelete(root, source, matcher, budget);
    rmSync(source, { recursive: stats.isDirectory() });
  } catch (error) {
    if (error instanceof EvaError) throw error;
    if (errorCode(error) === "ENOENT") throw new EvaError("file_not_found", `${requested} was not found.`);
    if (errorCode(error) === "EBUSY") throw notWritable("Another program has this open. Close it, then try again.");
    throw notWritable("Eva has no permission to delete this.");
  }
}

/** Removes the link itself. Windows removes a link to a folder, such as a junction, as a folder. */
function removeLink(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if (errorCode(error) !== "EPERM" && errorCode(error) !== "EISDIR") throw error;
    rmdirSync(path);
  }
}

/**
 * Why the vault sync keeps the file out of each commit, or null when a commit keeps it. A file
 * larger than the sync commits stays out, and so does a file that it scans and finds a token in.
 * `budget` counts the bytes that one delete reads, so a large folder cannot hold the core long.
 */
function whyNotCommitted(path: string, budget: { left: number }): string | null {
  const size = statSync(path).size;
  if (size > maxCommittedFileBytes) return "is larger than 50 MB, so no commit keeps it";
  if (size > maxScannedFileBytes) return null;
  budget.left -= size;
  if (budget.left < 0)
    throw notWritable("This folder holds too much to check from the page. Delete it on the computer.");
  return bytesContainSecretPattern(readFileSync(path)) ? "holds a secret, such as a token, that no commit keeps" : null;
}

/** Walks the folder without following a link, and throws at the first entry that no commit keeps. */
function checkFolderDelete(root: string, folder: string, matcher: SecretPaths, budget: { left: number }): void {
  let seen = 0;
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      seen += 1;
      if (seen > maxDeletedEntries)
        throw notWritable("This folder holds too many entries for the page. Delete it on the computer.");
      const path = join(current, entry.name);
      if (entry.name.toLowerCase() === hiddenName)
        throw notWritable("This folder holds a git repository, so Eva does not delete it from the page.");
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (!entry.isFile() || isEncryptedOnDisk(path)) continue;
      if (matcher.matches(relative(root, path).split(sep).join("/")))
        throw notWritable("This folder holds a secret file that no commit keeps, so Eva does not delete it.");
      const why = whyNotCommitted(path, budget);
      if (why !== null) throw notWritable(`${entry.name} in this folder ${why}. Eva does not delete the folder.`);
    }
  };
  walk(folder);
}

/** The most copies of one file that Duplicate numbers before it gives up. */
const maxCopyNumber = 1_000;

/**
 * Copies the file at `requested` next to itself, as `name copy.ext`, then `name copy 2.ext`, and
 * answers the new path. Throws `file_not_writable` for a folder, a link, a secret file and a file
 * that holds a token: a copy under a new name could slip past the rule that keeps it out of git.
 */
export function duplicateVaultFile(vaultPath: string, requested: string): string {
  const { root, folder, folderParts, name, source } = placeEntry(vaultPath, requested, "duplicate");
  const matcher = secretMatcherOf(root);
  const notFound = new EvaError("file_not_found", `${requested} was not found.`);
  if (!existsAt(source)) throw notFound;
  if (!isPlainFileEntry(source)) throw notWritable("Eva duplicates one file at a time, not a folder or a link.");
  // An encrypted file seals its own path inside, so a copy under another name would not open.
  if (matcher.matches([...folderParts, name].join("/")) || isEncryptedOnDisk(source))
    throw notWritable("A secret file stays out of reach of the page, so Eva does not duplicate it.");
  const bytes = readOwnFile(source, notFound);
  if (bytes.length <= maxScannedFileBytes && bytesContainSecretPattern(bytes))
    throw notWritable("This file holds a secret, such as a token, so Eva does not duplicate it.");
  for (let number = 1; number <= maxCopyNumber; number += 1) {
    const copy = copyNameOf(name, number);
    const parts = [...folderParts, copy];
    if (problemOfName(copy) !== null) throw notWritable("The name is too long for a copy. Rename the file first.");
    if (isLayoutEntry(parts) || matcher.matches(parts.join("/")))
      throw notWritable("Eva cannot give the copy a free name here.");
    try {
      // "wx" never writes through an entry that another program put at this name.
      writeFileSync(join(folder, copy), bytes, { flag: "wx" });
      return parts.join("/");
    } catch (error) {
      if (errorCode(error) === "EEXIST") continue;
      throw notWritable("Eva has no permission to write the copy here.");
    }
  }
  throw notWritable("This folder holds too many copies of the file. Rename some first.");
}

/**
 * Reads the file through one handle that follows no link, so a link that another program puts at
 * its name meanwhile cannot bring a file from outside the vault.
 */
function readOwnFile(source: string, notFound: EvaError): Buffer {
  let handle: number;
  try {
    handle = openSync(source, constants.O_RDONLY | noFollow | noWait);
  } catch (error) {
    if (errorCode(error) === "ENOENT") throw notFound;
    throw notWritable("Eva has no permission to read this.");
  }
  try {
    const stats = fstatSync(handle);
    if (!stats.isFile()) throw notWritable("Eva duplicates one file at a time, not a folder or a link.");
    if (stats.size > maxCopiedBytes) throw notWritable("This file is larger than 50 MB, so Eva does not duplicate it.");
    const bytes = Buffer.alloc(stats.size);
    return bytes.subarray(0, readSync(handle, bytes, 0, stats.size, 0));
  } finally {
    closeSync(handle);
  }
}

/** Windows has no such flag. There, `isPlainFileEntry` checks the entry just before. */
const noFollow: number = (constants as Partial<typeof constants>).O_NOFOLLOW ?? 0;

/** `Plan.md` gives `Plan copy.md`, then `Plan copy 2.md`. A name such as `.env` has no extension. */
function copyNameOf(name: string, number: number): string {
  const extension = extname(name);
  const stem = name.slice(0, name.length - extension.length);
  return `${stem} copy${number === 1 ? "" : ` ${String(number)}`}${extension}`;
}

/** The file that the Encrypt action moves, and its new name with the `.eva-secret` end. */
export interface EncryptMove {
  readonly from: string;
  readonly to: string;
}

/**
 * Checks the file that the person wants to encrypt, and gives its new name (#1108). The checks that
 * need the vault's key run in `VaultEncryption`, which makes the move inside a sync step.
 */
export function encryptMoveOf(vaultPath: string, requested: string): EncryptMove {
  const { root, path, notFound } = resolveInVault(vaultPath, requested);
  if (path === "") throw notWritable("Pick a file to encrypt.");
  const parts = path.split("/");
  const oldName = parts.pop() ?? "";
  const name = `${oldName}${encryptActionEnd}`;
  const nameProblem = problemOfName(name);
  if (nameProblem !== null) throw notWritable(nameProblem);
  const folder = resolveInVault(vaultPath, parts.join("/")).resolved;
  const folderParts = relative(root, folder)
    .split(sep)
    .filter((part) => part !== "");
  const from = [...folderParts, oldName].join("/");
  const to = [...folderParts, name].join("/");
  if (!existsAt(join(folder, oldName))) throw notFound;
  if (!isPlainFileEntry(join(folder, oldName)))
    throw notWritable("Eva encrypts one file at a time, not a folder or a link.");
  // The sync never encrypts a file of a clone or of `.eva/`, and Eva and her agents need some files plain.
  // A password change skips each scratch folder, so a file there would stay on the old key.
  if (
    isCloneFolderFile(from) ||
    isScratchPath(from) ||
    from.toLowerCase().startsWith(".eva/") ||
    isNeverEncrypted(from) ||
    !new SecretMatcher(fixedSecretPatterns).matches(to)
  )
    throw notWritable("Eva keeps this file plain, so she does not encrypt it.");
  if (existsAt(join(folder, name))) throw notWritable(`${name} is in this folder already.`);
  return { from, to };
}

/**
 * Checks the file that the person wants to decrypt, and gives its name without the `.eva-secret`
 * end (#1109). `VaultEncryption` decrypts it with the unlocked key, inside the vault lock.
 */
export function decryptMoveOf(vaultPath: string, requested: string): EncryptMove {
  const { root, path, notFound } = resolveInVault(vaultPath, requested);
  if (path === "") throw notWritable("Pick a file to decrypt.");
  const parts = path.split("/");
  const oldName = parts.pop() ?? "";
  const name = oldName.slice(0, -encryptActionEnd.length);
  if (!oldName.toLowerCase().endsWith(encryptActionEnd) || name === "")
    throw notWritable("Only a file with the .eva-secret end decrypts here. Change the patterns in Settings.");
  const nameProblem = problemOfName(name);
  if (nameProblem !== null) throw notWritable(nameProblem);
  const folder = resolveInVault(vaultPath, parts.join("/")).resolved;
  const folderParts = relative(root, folder)
    .split(sep)
    .filter((part) => part !== "");
  const source = join(folder, oldName);
  if (!existsAt(source)) throw notFound;
  if (!isPlainFileEntry(source) || !isEncryptedOnDisk(source))
    throw notWritable("This file is not encrypted, so Eva has nothing to decrypt.");
  const from = [...folderParts, oldName].join("/");
  const to = [...folderParts, name].join("/");
  // A clone has its own remote, and agents and git read the never-encrypted names as their own files.
  if (isCloneFolderFile(from) || isNeverEncrypted(to))
    throw notWritable("Eva keeps this file encrypted here. Move it first.");
  if (isPlainSecretName(to))
    throw notWritable(
      `Eva keeps a plain ${name} with a token out of each save, so the remote could lose it. Rename it first.`,
    );
  if (existsAt(join(folder, name))) throw notWritable(`${name} is in this folder already.`);
  return { from, to };
}

/** True for a file itself, never a folder or a link. */
function isPlainFileEntry(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/** Windows cannot hold these characters or these device names, and the vault goes to every machine. */
const forbiddenCharacters = /[<>:"/\\|?*]/;
const deviceName = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
/** Most file systems hold at most 255 bytes in a name. */
const maxNameBytes = 255;

function problemOfName(name: string): string | null {
  if (name === "" || name === "." || name === "..") return "Give the file or folder a name.";
  if (forbiddenCharacters.test(name) || hasControlCharacter(name))
    return 'A name cannot hold these characters: < > : " / \\ | ? * or a control character.';
  if (name.endsWith(".") || name.endsWith(" ")) return "A name cannot end with a dot or a space.";
  if (deviceName.test(name)) return `Windows keeps the name ${name} for a device. Pick another name.`;
  if (name.toLowerCase() === hiddenName) return "Git keeps this name for its own data.";
  if (Buffer.byteLength(name) > maxNameBytes) return "The name is too long.";
  return null;
}

function hasControlCharacter(name: string): boolean {
  for (let index = 0; index < name.length; index += 1) if (name.charCodeAt(index) < 32) return true;
  return false;
}

/** `.eva`, `Projects`, each project folder, its `repos` folder and each clone: the layout contract. */
function isLayoutEntry(parts: readonly string[]): boolean {
  const lower = parts.map((part) => part.toLowerCase());
  if (lower.length === 1) return lower[0] === ".eva" || lower[0] === "projects";
  if (lower[0] !== "projects") return false;
  // A note right in `Projects/`, such as its `AGENTS.md`, is the person's file, not a project folder.
  if (lower.length === 2) return !(lower[1] ?? "").endsWith(".md");
  return lower[2] === "repos" && lower.length <= 4;
}

/** True for any entry at `path`, a broken link too. */
function existsAt(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function sameEntry(first: string, second: string): boolean {
  const one = lstatSync(first);
  const other = lstatSync(second);
  return one.dev === other.dev && one.ino === other.ino;
}

function notWritable(reason: string): EvaError {
  return new EvaError("file_not_writable", reason);
}

/**
 * Writes through a temporary file and a rename, so a reader never sees half a file. The new file
 * gets the old mode: git tracks the run bit, and a vault file must not turn private either.
 */
function replaceText(resolved: string, text: string, stats: Stats): void {
  const temporaryPath = `${resolved}.${String(process.pid)}.${String(Date.now())}.tmp`;
  try {
    // "wx" never opens a file that is there already, such as a link that another program put at this name.
    writeFileSync(temporaryPath, text, { encoding: "utf-8", mode: 0o600, flag: "wx" });
    chmodSync(temporaryPath, stats.mode & 0o7777);
    renameSync(temporaryPath, resolved);
  } catch (error) {
    rmSync(temporaryPath, { force: true });
    throw error;
  }
}

/** The vault path of `requested` and the real path it leads to, inside the vault and outside git data. */
export function resolveInVault(
  vaultPath: string,
  requested: string,
): { readonly root: string; readonly path: string; readonly resolved: string; readonly notFound: EvaError } {
  const path = normalizedPath(requested);
  const notFound = new EvaError("file_not_found", `${path === "" ? "The vault" : path} was not found.`);
  // Windows reads a colon in a name as a file stream, which a name check cannot see through.
  // Elsewhere a colon is a plain character, such as in `Meeting 10:30.md`.
  if (process.platform === "win32" && path.split("/").some((part) => part.includes(":"))) throw notFound;
  let root: string;
  let resolved: string;
  try {
    root = realpathSync(vaultPath);
    resolved = realpathSync(join(root, path));
  } catch {
    throw notFound;
  }
  // The resolved path decides, so a link named `notes.txt` that leads to `.env` or `.git` is caught too.
  if (!isInside(root, resolved) || isGitData(root, resolved)) throw notFound;
  return { root, path, resolved, notFound };
}

type ReadFile =
  | { readonly kind: "text"; readonly stats: Stats; readonly text: string }
  | { readonly kind: "unreadable"; readonly size: number; readonly reason: string; readonly downloadable: boolean }
  | { readonly kind: "encrypted"; readonly size: number };

function shownFile(path: string, read: ReadFile, redact: (text: string) => string): BrowsedPath {
  if (read.kind === "unreadable")
    return { kind: "unreadable", path, size: read.size, reason: read.reason, downloadable: read.downloadable };
  if (read.kind === "encrypted") return { kind: "encrypted", path, size: read.size };
  // The byte order mark stays on disk only: a save puts it back.
  const plain = read.text.replace(/^\uFEFF/, "");
  const text = redact(plain);
  return {
    kind: "file",
    path,
    size: read.stats.size,
    text,
    version: fileVersion(read.text),
    editable: text === plain,
  };
}

/**
 * Reads the open file, never the path again, so a file that changes meanwhile cannot slip past the
 * checks. A named pipe opens without a wait, so it can never block the core.
 */
function readFile(resolved: string, notFound: EvaError, secret: boolean): ReadFile {
  const handle = openSync(resolved, constants.O_RDONLY | noWait);
  try {
    const stats = fstatSync(handle);
    if (!stats.isFile()) throw notFound;
    const unreadable = (reason: string, downloadable = true): ReadFile => ({
      kind: "unreadable",
      size: stats.size,
      reason,
      downloadable,
    });
    // Any file with Eva's header, whatever its name, such as a conflict copy (#707).
    const head = Buffer.alloc(Math.min(stats.size, 400));
    if (encryptedState(head.subarray(0, readSync(handle, head, 0, head.length, 0))) !== "plain")
      return { kind: "encrypted", size: stats.size };
    // A secret file that waits for its encryption, such as with no vault password yet.
    if (secret) return unreadable("This is a secret file. Eva shows it once it is encrypted.", false);
    if (stats.size > maxShownBytes) return unreadable("This file is larger than 1 MB, so Eva does not show it.");
    const bytes = Buffer.alloc(stats.size);
    const read = readSync(handle, bytes, 0, stats.size, 0);
    const text = textOf(bytes.subarray(0, read));
    if (text === null) return unreadable("This file is not plain text, so Eva cannot show it.");
    return { kind: "text", stats, text };
  } finally {
    closeSync(handle);
  }
}

/** The forward-slash path without empty or `.` parts. A `..` part stays, so the resolve check sees it. */
export function normalizedPath(requested: string): string {
  return requested
    .split(/[/\\]/)
    .filter((part) => part !== "" && part !== ".")
    .join("/");
}

/** True when the list names the file, by the path asked for or by its real path (#707). */
function isSecretPath(root: string, path: string, resolved: string): boolean {
  const matcher = secretMatcherOf(root);
  return matcher.matches(path) || matcher.matches(relative(root, resolved).split(sep).join("/"));
}

/** Any part named `.git`, in any case: Windows and macOS read `.GIT` as the same folder. */
export function isGitData(root: string, resolved: string): boolean {
  return relative(root, resolved)
    .split(sep)
    .some((part) => part.toLowerCase() === hiddenName);
}

export function errorCode(error: unknown): string | null {
  return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : null;
}

/** Folders first, then files, each by name. A link counts as what it points to, when that is inside the vault. */
function listFolder(root: string, folder: string): FileEntry[] {
  const entries: FileEntry[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name.toLowerCase() === hiddenName) continue;
    const path = join(folder, entry.name);
    const described = describeEntry(root, path, entry.name);
    const title = described.kind === "folder" ? projectTitleIn(root, path) : null;
    entries.push(title === null ? described : { ...described, title });
  }
  const order = { folder: 0, file: 1, other: 2 };
  return entries.sort(
    (first, second) => order[first.kind] - order[second.kind] || first.name.localeCompare(second.name),
  );
}

/** The front matter and the title of a project file come first, so a title read needs no more. */
const titleBytes = 64_000;

/**
 * The project title of `folder`, a folder in the vault's `Projects/`, or null. An `AGENTS.md` link
 * that leads out of the vault gives no title, so the page never shows a line of a file outside it.
 * The read goes through the open file, as `readFile` does, so a named pipe never blocks the core.
 */
export function projectTitleIn(root: string, folder: string): string | null {
  // `Projects` in any case, as `isLayoutEntry` reads it.
  if (relative(root, dirname(folder)).toLowerCase() !== "projects") return null;
  let handle: number;
  try {
    const agentsFile = realpathSync(join(folder, "AGENTS.md"));
    if (!isInside(root, agentsFile) || isGitData(root, agentsFile)) return null;
    handle = openSync(agentsFile, constants.O_RDONLY | noWait);
  } catch {
    return null;
  }
  try {
    if (!fstatSync(handle).isFile()) return null;
    const bytes = Buffer.alloc(titleBytes);
    const read = readSync(handle, bytes, 0, titleBytes, 0);
    // A full read can end inside a letter of several bytes. A line break never does.
    const end = read < titleBytes ? read : bytes.lastIndexOf(0x0a, read - 1) + 1;
    const text = textOf(bytes.subarray(0, end));
    return text === null ? null : projectTitleOf(text, basename(folder));
  } catch {
    return null;
  } finally {
    closeSync(handle);
  }
}

function describeEntry(root: string, path: string, name: string): FileEntry {
  try {
    const resolved = realpathSync(path);
    if (!isInside(root, resolved) || isGitData(root, resolved)) return { name, kind: "other", size: null };
    const stats = statSync(resolved);
    if (stats.isDirectory()) return { name, kind: "folder", size: null };
    if (stats.isFile()) return { name, kind: "file", size: stats.size };
  } catch {
    // A broken link, or a file that went away meanwhile.
  }
  return { name, kind: "other", size: null };
}

/** The UTF-8 text, or null for a binary file. A NUL byte near the start marks one, as git decides. */
export function textOf(bytes: Uint8Array): string | null {
  if (bytes.subarray(0, sniffBytes).includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}
