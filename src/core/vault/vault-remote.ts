import type { VaultBranches } from "./vault-branches.ts";
import type { VaultCommits } from "./vault-commits.ts";
import { firstLine, localTimeoutMs, networkTimeoutMs, unmergedPaths, type VaultGit } from "./vault-git.ts";
import type { VaultMerge } from "./vault-merge.ts";
import type { SyncState, VaultSyncState } from "./vault-sync-state.ts";
import type { CommitSecrets } from "./vault-commit-secrets.ts";

const maxPushAttempts = 3;

export interface VaultRemoteOptions {
  readonly git: VaultGit;
  readonly state: SyncState;
  readonly branches: VaultBranches;
  readonly commits: VaultCommits;
  readonly merge: VaultMerge;
  readonly commitSecrets: CommitSecrets;
  readonly now: () => Date;
}

/**
 * Owns the way to the remote: the rebase on its branch, the push with its retries, and the changes that git keeps in a
 * stash during a rebase. `VaultSync` fetches for a pull. A rebase that conflicts goes to `VaultMerge`.
 */
export class VaultRemote {
  private readonly options: VaultRemoteOptions;
  private readonly git: VaultGit;
  private readonly state: SyncState;
  private readonly branches: VaultBranches;
  private readonly commits: VaultCommits;
  private readonly merge: VaultMerge;
  private readonly commitSecrets: CommitSecrets;

  constructor(options: VaultRemoteOptions) {
    this.options = options;
    this.git = options.git;
    this.state = options.state;
    this.branches = options.branches;
    this.commits = options.commits;
    this.merge = options.merge;
    this.commitSecrets = options.commitSecrets;
  }

  async commitAndPush(branch: string): Promise<VaultSyncState> {
    const entries = await this.git.statusEntries();
    const committed = await this.commits.commitChanges(entries);
    if (!committed) return this.state.current;
    // A rebase needs a clean index, so the other notes stay committed here until a person picks a version.
    const unmerged = unmergedPaths(entries);
    if (unmerged.length > 0) return this.reportConflictMarkers(unmerged);
    // Before the rebase: a merge with the remote would make the unpushed commits impossible to take back.
    if (!(await this.commitSecrets.encryptUnpushedSecrets(branch))) return this.state.current;
    await this.pushWithRetry(branch);
    return this.state.current;
  }

  async pushWithRetry(branch: string): Promise<void> {
    let pushError = "";
    for (let attempt = 1; attempt <= maxPushAttempts; attempt += 1) {
      const fetched = await this.git.run(["fetch", "-q", "origin", branch], networkTimeoutMs);
      if (fetched.exitCode !== 0) {
        this.state.update({
          status: "offline",
          lastError: `The notes are committed here, but Eva could not reach the remote: ${firstLine(fetched)}`,
        });
        return;
      }
      if (!(await this.rebaseOnto(branch))) return;
      if (!(await this.branches.hasUnpushedCommits(branch))) {
        this.state.update({ status: "ok", lastError: null });
        return;
      }
      if (!(await this.commitSecrets.encryptUnpushedSecrets(branch))) return;
      const pushed = await this.git.run(["push", "-q", "origin", `HEAD:${branch}`], networkTimeoutMs);
      if (pushed.exitCode === 0) {
        this.state.update({ status: "ok", lastError: null, lastPushAt: this.options.now() });
        return;
      }
      pushError = firstLine(pushed);
    }
    this.state.update({ status: "error", lastError: `The push failed ${String(maxPushAttempts)} times: ${pushError}` });
  }

  /**
   * Rebases on the remote branch. On a conflict it aborts, keeps the local commits, and returns false.
   * When the autostash does not apply again, git can still exit 0: it leaves conflict markers in
   * the files, or keeps the edits only in the stash. Eva reports both as a conflict, and never
   * drops the stash.
   */
  async rebaseOnto(branch: string, { canMerge } = { canMerge: true }): Promise<boolean> {
    // A rebase drops a merge commit and replays its parents, so a resolved conflict would come back.
    if (await this.branches.hasUnpushedMerge(branch)) return this.merge.mergeRemote(branch);
    const stashesBefore = await this.stashCount();
    const rebase = await this.git.run(["rebase", "-q", "--autostash", `origin/${branch}`], localTimeoutMs);
    if (rebase.exitCode !== 0) {
      // The conflicted files tell a real conflict from a timeout or a git failure.
      // Eva started this rebase just now, so she aborts it also when git cannot tell the files: an open one stops each sync.
      const conflicted = unmergedPaths(await this.git.statusEntries().catch(() => []));
      await this.git.run(["rebase", "--abort"], localTimeoutMs);
      if (conflicted.length === 0) {
        this.state.update({ status: "error", lastError: `The rebase on the remote failed: ${firstLine(rebase)}` });
        return false;
      }
      const plan = await this.merge.mergePlan(branch);
      if (plan === null) return false;
      // A rebase replays each commit, so it can stop on a change that a later commit undid.
      // The merge of the two tips is then clean, and the phone would have no note to pick.
      // A pull can hold an edit that is not committed, and a merge has no autostash: the next save merges.
      if (plan.paths.length === 0) return canMerge && (await this.merge.mergeRemote(branch));
      this.merge.reportCommittedConflict(plan);
      return false;
    }
    const hasNewStash = (await this.stashCount()) > stashesBefore;
    let unmerged: string[];
    try {
      unmerged = unmergedPaths(await this.git.statusEntries());
    } catch (error) {
      // The next sync counts this stash as an old one, so its edits must go back now. With conflict markers in the
      // files, git refuses, and the next sync finds the markers.
      if (hasNewStash) await this.applyKeptStash();
      throw error;
    }
    if (unmerged.length > 0) {
      this.reportConflictMarkers(unmerged);
      return false;
    }
    if (hasNewStash) return this.applyKeptStash();
    this.state.update({ status: "ok", lastError: null });
    return true;
  }

  /**
   * Older git keeps the edits only in the stash when the autostash does not apply. Eva applies
   * the newest entry, which is that autostash, and never drops it. A clash then shows as
   * conflict markers, which the person resolves from the phone.
   */
  private async applyKeptStash(): Promise<boolean> {
    const applied = await this.git.run(["stash", "apply", "-q"], localTimeoutMs);
    const unmerged = unmergedPaths(await this.git.statusEntries());
    if (unmerged.length > 0) {
      this.reportConflictMarkers(unmerged);
      return false;
    }
    // No note conflicts here, so the phone has nothing to pick: this is an error, not a conflict.
    if (applied.exitCode !== 0) {
      this.state.update({
        status: "error",
        lastError: `Local edits clash with the remote, and git stash apply failed: ${firstLine(applied)} Git keeps the edits in the stash.`,
      });
      return false;
    }
    this.state.update({ status: "ok", lastError: null });
    return true;
  }

  private async stashCount(): Promise<number> {
    const list = await this.git.run(["stash", "list"], localTimeoutMs);
    return list.stdout.split("\n").filter((line) => line.trim().length > 0).length;
  }

  reportConflictMarkers(paths: readonly string[]): VaultSyncState {
    return this.state.update({
      status: "conflict",
      lastError: `These notes have edits here that clash with the remote: ${paths.join(", ")}. Nothing was pushed.`,
    });
  }
}
