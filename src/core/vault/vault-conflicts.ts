import { rmSync } from "node:fs";
import { join } from "node:path";
import type { VaultBranches } from "./vault-branches.ts";
import type { VaultCommits } from "./vault-commits.ts";
import { firstLine, localTimeoutMs, unmergedPaths, type VaultGit } from "./vault-git.ts";
import {
  parseStageEntries,
  type ConflictChoice,
  type ConflictedPath,
  type VaultMerge,
  type Version,
} from "./vault-merge.ts";
import type { VaultRemote } from "./vault-remote.ts";
import type { SyncState, VaultSyncState } from "./vault-sync-state.ts";

/**
 * "committed": commits here and on the remote change the same lines. "uncommitted": an edit
 * that was not committed yet clashes with the remote, and the file holds conflict markers.
 */
export type ConflictKind = "committed" | "uncommitted";

export interface ConflictSummary {
  readonly path: string;
  readonly kind: ConflictKind;
  /** A committed conflict waits until every note has a pick. */
  readonly picked: ConflictChoice | null;
}

export interface VaultConflict extends ConflictSummary {
  /** The text of each version, so the person can compare them. Null: that side deleted the note, or it is not short text. */
  readonly mine: string | null;
  readonly theirs: string | null;
}

export interface VaultConflictReport {
  readonly state: VaultSyncState;
  readonly conflicts: readonly VaultConflict[];
}

/** The answer to a pick has no texts: each text costs git processes, and a tap must answer fast. */
export interface ConflictResolution {
  readonly state: VaultSyncState;
  readonly conflicts: readonly ConflictSummary[];
  /** False when the note had no conflict: nothing changed. */
  readonly found: boolean;
}

type ListedConflict = ConflictSummary & ConflictedPath;

/** A note conflict shows each version only up to this size: the page compares them line by line. */
const maxComparedTextBytes = 200_000;

export interface VaultConflictsOptions {
  readonly vaultPath: string;
  readonly git: VaultGit;
  readonly state: SyncState;
  readonly branches: VaultBranches;
  readonly commits: VaultCommits;
  readonly merge: VaultMerge;
  readonly remote: VaultRemote;
}

/**
 * Owns what the person sees and answers about a conflict: the list of the notes with the text of both versions, and the
 * step after an answer. `VaultMerge` keeps the pick of a conflict in commits. A conflict in the files of the vault,
 * with no commit yet, is resolved here at once.
 */
export class VaultConflicts {
  private readonly options: VaultConflictsOptions;
  private readonly git: VaultGit;
  private readonly state: SyncState;
  private readonly branches: VaultBranches;
  private readonly commits: VaultCommits;
  private readonly merge: VaultMerge;
  private readonly remote: VaultRemote;

  constructor(options: VaultConflictsOptions) {
    this.options = options;
    this.git = options.git;
    this.state = options.state;
    this.branches = options.branches;
    this.commits = options.commits;
    this.merge = options.merge;
    this.remote = options.remote;
  }

  /** The notes that conflict now, from git itself, so the list survives a restart. */
  async report(): Promise<VaultConflictReport> {
    const conflicts: VaultConflict[] = [];
    for (const { mine, theirs, ...summary } of await this.listConflicts()) {
      conflicts.push({ ...summary, mine: await this.versionText(mine), theirs: await this.versionText(theirs) });
    }
    return { state: this.state.current, conflicts };
  }

  /**
   * Applies a person's pick for one note. After the last note, Eva commits the result and pushes.
   * Git keeps both versions: a committed conflict ends in a merge commit with both parents, and an
   * uncommitted edit stays in the stash.
   */
  async resolve(path: string, choice: ConflictChoice): Promise<ConflictResolution> {
    const found = await this.applyPick(path, choice);
    const conflicts = (await this.listConflicts()).map(({ path: notePath, kind, picked }) => ({
      path: notePath,
      kind,
      picked,
    }));
    return { state: this.state.current, conflicts, found };
  }

  /** Each conflicted note with the git objects of its two versions. */
  private async listConflicts(): Promise<ListedConflict[]> {
    const branch = await this.branches.checkedDefaultBranch();
    if (branch === null) return [];
    const unmerged = unmergedPaths(await this.git.statusEntries());
    if (unmerged.length > 0) {
      const stages = await this.unmergedStages();
      // Stage 3 is this machine's edit, from the stash; stage 2 is the remote's version (see resolveUncommitted).
      return unmerged.map((path) => ({
        path,
        kind: "uncommitted",
        picked: null,
        mine: stages.get(path)?.get("3") ?? null,
        theirs: stages.get(path)?.get("2") ?? null,
      }));
    }
    // A read reports a merge-tree failure only while a conflict is open: a clean vault raises no alert.
    const plan = await this.merge.mergePlan(branch, this.state.current.status === "conflict");
    if (plan === null) return [];
    this.merge.dropStalePicks(plan);
    return plan.paths.map(({ path, mine, theirs }) => ({
      path,
      kind: "committed",
      picked: this.merge.pickOf(path),
      mine,
      theirs,
    }));
  }

  /** The versions of each unmerged path, by stage. Empty when git fails: the list then shows no text. */
  private async unmergedStages(): Promise<Map<string, Map<string, Version>>> {
    const stages = new Map<string, Map<string, Version>>();
    const listed = await this.git.run(["ls-files", "-u", "-z"], localTimeoutMs);
    if (listed.exitCode !== 0) return stages;
    for (const { path, stage, version } of parseStageEntries(listed.stdout)) {
      const sides = stages.get(path) ?? new Map<string, Version>();
      sides.set(stage, version);
      stages.set(path, sides);
    }
    return stages;
  }

  /** The text of one version, or null for a deleted, binary or long one: a phone cannot compare those. */
  private async versionText(version: Version | null): Promise<string | null> {
    if (version === null) return null;
    const size = await this.git.run(["cat-file", "-s", version.oid], localTimeoutMs);
    if (size.exitCode !== 0 || Number(size.stdout.trim()) > maxComparedTextBytes) return null;
    const blob = await this.git.run(["cat-file", "blob", version.oid], localTimeoutMs);
    if (blob.exitCode !== 0 || blob.stdout.includes("\0")) return null;
    return blob.stdout;
  }

  /** Returns false when the note has no conflict. */
  private async applyPick(path: string, choice: ConflictChoice): Promise<boolean> {
    const branch = await this.branches.checkedDefaultBranch();
    if (branch === null) return false;
    const entries = await this.git.statusEntries();
    const unmerged = unmergedPaths(entries);
    if (unmerged.length > 0) {
      if (!unmerged.includes(path)) return false;
      if ((await this.resolveUncommitted(path, choice)) && unmerged.length === 1)
        await this.remote.commitAndPush(branch);
      return true;
    }
    // The edits go into a commit first: the pick then binds to the version that the merge uses,
    // and the fast-forward never meets an edit.
    if (!(await this.commits.commitChanges(entries))) return false;
    const plan = await this.merge.mergePlan(branch);
    const conflicted = plan?.paths.find((entry) => entry.path === path);
    if (plan === null || conflicted === undefined) return false;
    this.merge.setPick(conflicted, choice);
    this.merge.dropStalePicks(plan);
    if (this.merge.needsPick(plan)) return true;
    if (await this.merge.mergeRemote(branch)) await this.remote.pushWithRetry(branch);
    return true;
  }

  /**
   * Writes the pick into the index and the file. In this state, stage 2 is the remote's version
   * (HEAD after the rebase) and stage 3 is this machine's edit, from the stash.
   */
  private async resolveUncommitted(path: string, choice: ConflictChoice): Promise<boolean> {
    const listed = await this.git.run(["ls-files", "-u", "-z", "--", path], localTimeoutMs);
    if (listed.exitCode !== 0) return this.state.failStep("ls-files", listed);
    const stages = new Map(
      parseStageEntries(listed.stdout)
        .filter((entry) => entry.path === path)
        .map((entry) => [entry.stage, entry.version]),
    );
    const entry = { path, mine: stages.get("3") ?? null, theirs: stages.get("2") ?? null };
    // With neither version listed, a pick would delete the note.
    if (entry.mine === null && entry.theirs === null) {
      this.state.update({ status: "error", lastError: `Git lists no version of ${path}.` });
      return false;
    }
    const written = await this.merge.writePick(entry, choice, "HEAD", {});
    if (written === null) return false;
    for (const removed of written.removed) rmSync(join(this.options.vaultPath, removed), { force: true });
    if (written.kept.length === 0) return true;
    const checkout = await this.git.run(["checkout", "--", ...written.kept], localTimeoutMs);
    if (checkout.exitCode !== 0) {
      this.state.update({ status: "error", lastError: `git checkout failed: ${firstLine(checkout)}` });
      return false;
    }
    return true;
  }
}
