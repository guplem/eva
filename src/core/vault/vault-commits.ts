import { failureReason } from "../../shared/process-runner.ts";
import { keepsOldScratch } from "../files/vault-files.ts";
import { isProjectFileOfEva, isScratchFile, withheldReason, type PrepareFile } from "./vault-commit-rules.ts";
import { localTimeoutMs, pathsOnStdin, unmergedPaths, type StatusEntry, type VaultGit } from "./vault-git.ts";
import type { SyncState, WithheldFile } from "./vault-sync-state.ts";

/** What the sync needs from the secret files of the vault. Without it, Eva encrypts nothing. */
export interface SecretFileGuard {
  round(): PrepareFile;
  /** True for a file of a commit that holds a secret in plain text, which must never reach the remote. */
  isPlainSecret(relativePath: string, bytes: Uint8Array): boolean;
}

export interface VaultCommitsOptions {
  readonly vaultPath: string;
  readonly git: VaultGit;
  readonly state: SyncState;
  readonly now: () => Date;
  readonly secrets?: SecretFileGuard | undefined;
}

/** Commits the changes of the vault, without the files that must stay out, and encrypts the secret files first. */
export class VaultCommits {
  private readonly options: VaultCommitsOptions;
  private readonly git: VaultGit;
  private readonly state: SyncState;

  constructor(options: VaultCommitsOptions) {
    this.options = options;
    this.git = options.git;
    this.state = options.state;
  }

  /** Returns false when the commit failed; true when it committed or had nothing to commit. */
  async commitChanges(given: readonly StatusEntry[], retried = false, message?: string): Promise<boolean> {
    const prepare = this.options.secrets?.round() ?? null;
    // The round can write .gitattributes, so the status is read again after it starts.
    const entries = prepare === null ? given : await this.git.statusEntries();
    const unmerged = unmergedPaths(entries);
    const withheld: WithheldFile[] = [];
    const kept: string[] = [];
    let stagedScratch = false;
    const oldScratch = keepsOldScratch(this.options.vaultPath);
    for (const { code, path } of entries) {
      if (unmerged.includes(path)) continue;
      if (isScratchFile(this.options.vaultPath, path, oldScratch) || isProjectFileOfEva(this.options.vaultPath, path)) {
        // An untracked file stays out of a plain commit anyway; a staged one needs --only.
        if (!code.startsWith(" ") && !code.startsWith("?")) stagedScratch = true;
        continue;
      }
      const reason = withheldReason(this.options.vaultPath, path, prepare);
      if (reason === null) kept.push(path);
      else withheld.push({ path, reason });
    }
    this.state.update({ withheldFiles: withheld });
    if (kept.length === 0) return true;

    // The old path of a staged rename, and a staged deletion (`git rm`), are in neither the folder
    // nor the index, so `git add` refuses them ("did not match any files"). Their removal is staged
    // already; the commit still takes it. After `git rm --cached`, the file is still in the folder
    // ("??"), and the add puts it back.
    const untracked = new Set(entries.filter((entry) => entry.code === "??").map((entry) => entry.path));
    const stagedRemovals = new Set(
      entries
        .filter((entry) => (entry.isStagedSource === true || entry.code === "D ") && !untracked.has(entry.path))
        .map((entry) => entry.path),
    );
    // git add refuses a path that the .gitignore lists, even to record its removal, so a tracked
    // file that is deleted from an ignored folder leaves the index this way instead (#783).
    // update-index never adds a file that git does not track.
    const deleted = new Set(entries.filter((entry) => entry.code[1] === "D").map((entry) => entry.path));
    const toRemove = kept.filter((path) => deleted.has(path) && !stagedRemovals.has(path));
    if (toRemove.length > 0) {
      const removed = await this.git.run(
        ["update-index", "--remove", "-z", "--stdin"],
        localTimeoutMs,
        {},
        toRemove.join("\0"),
      );
      if (removed.exitCode !== 0) {
        this.state.update({ status: "error", lastError: `git update-index failed: ${failureReason(removed, "git")}` });
        return false;
      }
    }
    const toAdd = kept.filter((path) => !stagedRemovals.has(path) && !deleted.has(path));
    const add =
      toAdd.length === 0
        ? null
        : await this.git.run(["add", "-A", ...pathsOnStdin], localTimeoutMs, {}, toAdd.join("\0"));
    if (add !== null && add.exitCode !== 0) {
      // A person or an agent can rename a new note between the status read and the add (#631).
      // A fresh status no longer lists it, so one more try saves the other notes.
      if (!retried) {
        const fresh = await this.git.statusEntries();
        const listed = new Set(fresh.map((entry) => entry.path));
        if (toAdd.some((path) => !listed.has(path))) return this.commitChanges(fresh, true, message);
      }
      this.state.update({ status: "error", lastError: `git add failed: ${failureReason(add, "git")}` });
      return false;
    }
    // A file that was staged and then deleted is gone after the add, and in no commit, so
    // `commit --only` refuses its path ("did not match any file").
    const addedThenDeleted = new Set(entries.filter((entry) => entry.code === "AD").map((entry) => entry.path));
    const committed = kept.filter((path) => !addedThenDeleted.has(path));
    if (committed.length === 0) return true;
    // The add can undo every change, such as a `git rm --cached` of a file that is still in the
    // folder, and git refuses an empty commit.
    if ((await this.git.run(["diff", "--cached", "--quiet"], localTimeoutMs)).exitCode === 0) return true;
    const plural = committed.length === 1 ? "file" : "files";
    // git refuses a full commit while a file has conflict markers, and a pick or a person can stage
    // a withheld or scratch file: --only commits just the kept files.
    const needsOnly = unmerged.length > 0 || withheld.length > 0 || stagedScratch;
    const onlyKept = needsOnly ? ["--only", ...pathsOnStdin] : [];
    const commit = await this.git.run(
      // --no-verify: a git hook in the vault must never block an autosave (lesson 27).
      [
        "commit",
        "-q",
        "--no-verify",
        "-m",
        message ?? `eva: autosave (${String(committed.length)} ${plural})`,
        ...onlyKept,
      ],
      localTimeoutMs,
      {},
      needsOnly ? committed.join("\0") : undefined,
    );
    if (commit.exitCode !== 0) {
      this.state.update({ status: "error", lastError: `git commit failed: ${failureReason(commit, "git")}` });
      return false;
    }
    this.state.update({ lastCommitAt: this.options.now() });
    return true;
  }

  /**
   * Encrypts each plain secret file now, with no commit, such as when the person adds a pattern
   * (#707). A plain secret file is always a change, since each commit holds it only encrypted.
   */
  async encryptSecrets(): Promise<void> {
    const prepare = this.options.secrets?.round();
    if (prepare === undefined) return;
    // A commit can hold a plain secret from before the password or a new pattern, so the tracked files count too.
    const tracked = await this.git.run(["ls-files", "-z"], localTimeoutMs);
    // When git cannot tell the new files, they wait for the next commit, which encrypts each file that it takes.
    const changed = await this.git.statusEntries().catch(() => []);
    const paths = new Set([
      ...changed.map((entry) => entry.path),
      ...(tracked.exitCode === 0 ? tracked.stdout.split("\0").filter((path) => path.length > 0) : []),
    ]);
    const oldScratch = keepsOldScratch(this.options.vaultPath);
    for (const path of paths)
      if (
        !path.endsWith("/") &&
        !isScratchFile(this.options.vaultPath, path, oldScratch) &&
        !isProjectFileOfEva(this.options.vaultPath, path)
      )
        prepare(path);
  }
}
