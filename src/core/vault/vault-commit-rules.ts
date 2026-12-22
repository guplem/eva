/** Which files of the vault never reach a commit, and why. The sync, the snapshots and the file explorer share these rules. */
import { lstatSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { bytesContainSecretPattern } from "../../shared/redaction.ts";
import { sandboxPlaceholderFiles } from "../../shared/shell-wall-settings.ts";
import { scratchFolderOf } from "../files/scratch-folders.ts";
import { mentionsFolderName } from "../projects/clone-files.ts";
import type { WithheldReason } from "./vault-sync-state.ts";

/** Files bigger than this are not scanned for secrets: binaries, archives, exports. */
export const maxScannedFileBytes = 1_000_000;

/** GitHub refuses a push with a file over 100 MB, and then every later push fails too. */
export const maxCommittedFileBytes = 50 * 1024 * 1024;

/** Decides one file of a round of the secret files: null to commit it as it is now, or why it stays out. */
export type PrepareFile = (relativePath: string) => WithheldReason | null;

/**
 * A file over the size limit stays out of the commit everywhere. A file outside a project
 * folder that holds a secret stays out too. Before both checks, the round of the secret files
 * encrypts a secret file in place, or says why it stays out (#707). A project folder has no
 * exception any more: its secrets reach the vault only encrypted.
 */
export function withheldReason(
  vaultPath: string,
  relativePath: string,
  prepare: PrepareFile | null,
): WithheldReason | null {
  const prepared = prepare?.(relativePath) ?? null;
  if (prepared !== null) return prepared;
  const absolutePath = join(vaultPath, relativePath);
  try {
    const info = statSync(absolutePath);
    if (!info.isFile()) return null;
    if (info.size > maxCommittedFileBytes) return "too_large";
    if (info.size > maxScannedFileBytes) return null;
    return bytesContainSecretPattern(readFileSync(absolutePath)) ? "secret" : null;
  } catch {
    return null;
  }
}

/**
 * A file that Eva or a chat's sandbox puts in a project: a copy for a chat, or an empty placeholder
 * of the shell sandbox in a project folder (#759). It reaches no commit and no snapshot.
 */
export function isProjectFileOfEva(vaultPath: string, relativePath: string): boolean {
  return isProjectCopyFile(relativePath) || isSandboxPlaceholder(vaultPath, relativePath);
}

/**
 * A scratch folder holds files received from a chat, such as a bank statement, so it never reaches
 * a commit, whatever the vault's .gitignore says (#415). A removal still commits: it takes an old
 * scratch file out of the tree. lstat, so a broken link in a scratch folder is not read as a removal.
 * The old `Scratch/` counts only in an old vault: in a new one, it is the person's own folder (#767).
 */
export function isScratchFile(vaultPath: string, relativePath: string, oldScratch: boolean): boolean {
  const folder = scratchFolderOf(relativePath);
  if (folder === null || (!folder.includes("/") && !oldScratch)) return false;
  try {
    lstatSync(join(vaultPath, relativePath));
    return true;
  } catch {
    return false;
  }
}

/**
 * True for a path in a project's `repos/` folder: the clones, and the line that Eva writes there
 * for a clone chat (#774). The vault's `.gitignore` usually lists the folder. A vault without that
 * line must not commit them either. Windows and macOS ignore the case of a name.
 */
export function isCloneFolderFile(relativePath: string): boolean {
  const parts = relativePath.split("/").map((part) => part.toLowerCase());
  return parts.length > 3 && parts[0] === "projects" && parts[2] === "repos";
}

/**
 * True for a copy of a mentioned file in a project folder, `Projects/<id>/.mentions/` (#753). A
 * specialist chat gets it for one turn, and Eva removes it after the turn. A copy that a crash
 * leaves behind must not reach a commit either, whatever the vault's .gitignore says.
 */
function isFolderMentionCopy(relativePath: string): boolean {
  const parts = relativePath.split("/").map((part) => part.toLowerCase());
  return parts.length > 3 && parts[0] === "projects" && parts[2] === mentionsFolderName;
}

/** True for a file that Eva puts in a project for its chats, which never reaches a commit or a snapshot. */
function isProjectCopyFile(relativePath: string): boolean {
  return isCloneFolderFile(relativePath) || isFolderMentionCopy(relativePath);
}

/**
 * True for an empty file with a name that the shell sandbox protects, right in a project folder,
 * `Projects/<id>/<name>` (#759). The sandbox puts it there while a command of a chat in that folder
 * runs, and a command that pi stops hard leaves it. A file with content is the person's own.
 */
function isSandboxPlaceholder(vaultPath: string, relativePath: string): boolean {
  const parts = relativePath.split("/");
  if (parts.length !== 3 || parts[0]?.toLowerCase() !== "projects") return false;
  if (!sandboxPlaceholderFiles.includes(parts[2] ?? "")) return false;
  try {
    const info = lstatSync(join(vaultPath, relativePath));
    return info.isFile() && info.size === 0;
  } catch {
    return false;
  }
}
