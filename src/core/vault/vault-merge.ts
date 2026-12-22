import { existsSync, rmSync } from "node:fs";
import { join, posix } from "node:path";
import { firstLine, localTimeoutMs, type VaultGit } from "./vault-git.ts";
import type { SyncState, VaultSyncState } from "./vault-sync-state.ts";

/** "both" keeps this machine's version at the path and the other version in a copy beside it. */
export type ConflictChoice = "mine" | "theirs" | "both";

export interface Version {
  readonly mode: string;
  readonly oid: string;
}

/** A conflicted path and its two versions; null where that side deleted the file. */
export interface ConflictedPath {
  readonly path: string;
  readonly mine: Version | null;
  readonly theirs: Version | null;
}

/** The result of merging the remote into HEAD: the merged tree, and the paths that conflict. */
export interface MergePlan {
  readonly tree: string;
  readonly paths: readonly ConflictedPath[];
}

export interface VaultMergeOptions {
  readonly vaultPath: string;
  readonly git: VaultGit;
  readonly state: SyncState;
  readonly now: () => Date;
}

/**
 * Owns the person's picks for the notes that conflict in commits, in memory only, and the merge that uses them. The
 * merge waits until each note has a pick. A pick ends when either side of its note changes.
 */
export class VaultMerge {
  private readonly options: VaultMergeOptions;
  private readonly git: VaultGit;
  private readonly state: SyncState;
  /**
   * The picks of a committed conflict, by path, with the versions at the time of the pick, until
   * every note has one. Memory is enough: a restart loses only these picks, and git still holds
   * every version.
   */
  private readonly picks: Map<string, { choice: ConflictChoice; versions: ConflictedPath }>;

  constructor(options: VaultMergeOptions) {
    this.options = options;
    this.git = options.git;
    this.state = options.state;
    this.picks = new Map();
  }

  /** The person's pick for a note, or null while it waits for one. */
  pickOf(path: string): ConflictChoice | null {
    return this.picks.get(path)?.choice ?? null;
  }

  /** Keeps a pick with the versions that the person saw. */
  setPick(versions: ConflictedPath, choice: ConflictChoice): void {
    this.picks.set(versions.path, { choice, versions });
  }

  /** True while a note of the merge has no pick. */
  needsPick(plan: MergePlan): boolean {
    return plan.paths.some((entry) => !this.picks.has(entry.path));
  }

  /**
   * Merges the remote into HEAD without touching a file until the end: the merge-tree result goes
   * into a temporary index, each conflicted path gets its pick, and a fast-forward moves the
   * worktree. Git refuses that fast-forward when it would overwrite an edit. A missing pick
   * reports the conflict instead.
   */
  async mergeRemote(branch: string): Promise<boolean> {
    const upToDate = await this.git.run(["merge-base", "--is-ancestor", `origin/${branch}`, "HEAD"], localTimeoutMs);
    if (upToDate.exitCode === 0) return true;
    const plan = await this.mergePlan(branch);
    if (plan === null) return false;
    // The commit before the merge can hold a newer edit of a picked note.
    this.dropStalePicks(plan);
    if (this.needsPick(plan)) {
      this.reportCommittedConflict(plan);
      return false;
    }
    const indexFile = join(this.options.vaultPath, ".git", "eva-merge-index");
    const environment = { GIT_INDEX_FILE: indexFile };
    rmSync(indexFile, { force: true });
    try {
      if (!(await this.gitStep(["read-tree", plan.tree], environment))) return false;
      for (const entry of plan.paths) {
        if ((await this.writePick(entry, this.pickOf(entry.path) ?? "mine", plan.tree, environment)) === null)
          return false;
      }
      const tree = await this.git.run(["write-tree"], localTimeoutMs, environment);
      if (tree.exitCode !== 0) return this.state.failStep("write-tree", tree);
      const count = plan.paths.length;
      const message =
        count === 0
          ? "eva: merge the remote"
          : `eva: resolve a conflict (${String(count)} ${count === 1 ? "file" : "files"})`;
      const commit = await this.git.run(
        ["commit-tree", tree.stdout.trim(), "-p", "HEAD", "-p", `origin/${branch}`, "-m", message],
        localTimeoutMs,
      );
      if (commit.exitCode !== 0) return this.state.failStep("commit-tree", commit);
      if (!(await this.gitStep(["merge", "--ff-only", "-q", commit.stdout.trim()], {}))) return false;
    } finally {
      rmSync(indexFile, { force: true });
    }
    this.picks.clear();
    this.state.update({ status: "ok", lastError: null, lastCommitAt: this.options.now() });
    return true;
  }

  /**
   * What a merge of the remote into HEAD gives, from `git merge-tree`, which touches no file.
   * In its output, stage 2 is HEAD (this machine) and stage 3 is the remote.
   */
  async mergePlan(branch: string, reportFailure = true): Promise<MergePlan | null> {
    const merged = await this.git.run(
      ["merge-tree", "-z", "--write-tree", "--no-messages", "HEAD", `origin/${branch}`],
      localTimeoutMs,
    );
    if (merged.exitCode !== 0 && merged.exitCode !== 1) {
      if (reportFailure) {
        this.state.update({
          status: "error",
          lastError: `git merge-tree failed: ${firstLine(merged)}${/unknown option|usage:/i.test(merged.stderr) ? " To resolve a conflict from the phone, Eva needs git 2.38 or newer on this machine." : ""}`,
        });
      }
      return null;
    }
    const [tree = "", ...fields] = merged.stdout.split("\0");
    const byPath = new Map<string, { mine: Version | null; theirs: Version | null }>();
    for (const { path, stage, version } of parseStageEntries(fields.join("\0"))) {
      const sides = byPath.get(path) ?? { mine: null, theirs: null };
      if (stage === "2") sides.mine = version;
      if (stage === "3") sides.theirs = version;
      byPath.set(path, sides);
    }
    return { tree: tree.trim(), paths: [...byPath].map(([path, sides]) => ({ path, ...sides })) };
  }

  /** A pick holds only for the versions at the time of the pick: a newer edit on either side asks again. */
  dropStalePicks(plan: MergePlan): void {
    for (const [path, { versions }] of this.picks) {
      const current = plan.paths.find((entry) => entry.path === path);
      const same =
        current !== undefined &&
        current.mine?.oid === versions.mine?.oid &&
        current.theirs?.oid === versions.theirs?.oid;
      if (!same) this.picks.delete(path);
    }
  }

  /**
   * Sets the picked version of one path in an index, and the copy for "both". Returns the paths
   * that the index keeps and the paths that it removes, or null when git failed.
   */
  async writePick(
    entry: ConflictedPath,
    choice: ConflictChoice,
    tree: string,
    environment: Readonly<Record<string, string>>,
  ): Promise<{ kept: string[]; removed: string[] } | null> {
    const keep = choice === "mine" ? entry.mine : choice === "theirs" ? entry.theirs : (entry.mine ?? entry.theirs);
    const kept: string[] = [];
    const removed: string[] = [];
    const steps: string[][] = [];
    if (keep === null) {
      steps.push(["update-index", "--force-remove", "--", entry.path]);
      removed.push(entry.path);
    } else {
      steps.push(["update-index", "--add", "--cacheinfo", keep.mode, keep.oid, entry.path]);
      kept.push(entry.path);
    }
    if (choice === "both" && entry.mine !== null && entry.theirs !== null) {
      const copy = await this.freeCopyPath(entry.path, tree);
      steps.push(["update-index", "--add", "--cacheinfo", entry.theirs.mode, entry.theirs.oid, copy]);
      kept.push(copy);
    }
    for (const step of steps) {
      const result = await this.git.run(step, localTimeoutMs, environment);
      if (result.exitCode !== 0) {
        this.state.update({ status: "error", lastError: `git update-index failed: ${firstLine(result)}` });
        return null;
      }
    }
    return { kept, removed };
  }

  /** `Plan (conflict copy).md` beside `Plan.md`, with a number when that name is taken. */
  private async freeCopyPath(path: string, tree: string): Promise<string> {
    const folder = posix.dirname(path);
    const extension = posix.extname(path);
    const stem = posix.basename(path, extension);
    for (let number = 1; ; number += 1) {
      const name = `${stem} (conflict copy${number === 1 ? "" : ` ${String(number)}`})${extension}`;
      const candidate = folder === "." ? name : `${folder}/${name}`;
      const inTree = await this.git.run(["cat-file", "-e", `${tree}:${candidate}`], localTimeoutMs);
      if (inTree.exitCode !== 0 && !existsSync(join(this.options.vaultPath, candidate))) return candidate;
    }
  }

  private async gitStep(
    arguments_: readonly string[],
    environment: Readonly<Record<string, string>>,
  ): Promise<boolean> {
    const result = await this.git.run(arguments_, localTimeoutMs, environment);
    return result.exitCode === 0 || this.state.failStep(arguments_[0] ?? "", result);
  }

  reportCommittedConflict(plan: MergePlan): VaultSyncState {
    return this.state.update({
      status: "conflict",
      lastError: `These notes changed here and on the remote: ${plan.paths.map((entry) => entry.path).join(", ")}. The notes are committed here; nothing was pushed.`,
    });
  }
}

/** The `<mode> <oid> <stage>\t<path>` entries of `git ls-files -u -z` and `git merge-tree -z`. */
export function parseStageEntries(output: string): { path: string; stage: string; version: Version }[] {
  const entries: { path: string; stage: string; version: Version }[] = [];
  for (const field of output.split("\0")) {
    const match = /^(\d+) ([0-9a-f]+) (\d)\t([\s\S]+)$/.exec(field);
    if (match === null) continue;
    const [, mode = "", oid = "", stage = "", path = ""] = match;
    entries.push({ path, stage, version: { mode, oid } });
  }
  return entries;
}
