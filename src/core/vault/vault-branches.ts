import { statSync } from "node:fs";
import { join } from "node:path";
import type { Logger } from "../../shared/logger.ts";
import { firstLine, localTimeoutMs, networkTimeoutMs, unmergedCodes, type VaultGit } from "./vault-git.ts";
import { upgradeBranchVersion } from "./vault-structure.ts";
import type { SyncState } from "./vault-sync-state.ts";

/** The text of a sync that waits for a vault upgrade. */
const upgradePausedText = "Paused for the vault upgrade. Ask the Assistant to finish or drop it.";

export interface VaultBranchesOptions {
  readonly vaultPath: string;
  readonly git: VaultGit;
  readonly state: SyncState;
  readonly logger?: Logger | undefined;
}

/**
 * Owns the answer to which branch Eva syncs, and the check that the vault is on it: another branch, the branch of an
 * upgrade or a rebase that a crash left stops the step. It also tells what the branch holds that the remote does not.
 */
export class VaultBranches {
  private readonly options: VaultBranchesOptions;
  private readonly git: VaultGit;
  private readonly state: SyncState;

  constructor(options: VaultBranchesOptions) {
    this.options = options;
    this.git = options.git;
    this.state = options.state;
  }

  /** The branch that Eva syncs. */
  async mainBranch(): Promise<string> {
    const current = (await this.git.run(["rev-parse", "--abbrev-ref", "HEAD"], localTimeoutMs)).stdout.trim();
    return this.defaultBranch(current);
  }

  /** The branch that Eva syncs, or null with a reported reason when the vault is on another one. */
  async checkedDefaultBranch(): Promise<string | null> {
    if (this.rebaseInProgress() && !(await this.abortLeftoverRebase())) return null;
    const current = (await this.git.run(["rev-parse", "--abbrev-ref", "HEAD"], localTimeoutMs)).stdout.trim();
    // The open branch of a vault upgrade is its mark, so the pause survives a restart (#773).
    if (upgradeBranchVersion(current) !== null) {
      this.state.update({ status: "paused", lastError: upgradePausedText });
      return null;
    }
    const defaultBranch = await this.defaultBranch(current);
    if (current !== defaultBranch) {
      // The person may have meant the switch, so the text names both branches and asks, not orders.
      this.state.update({
        status: "skipped",
        lastError: `Eva syncs ${defaultBranch}, but the vault is on ${current}. If ${defaultBranch} is right, ask the Assistant to switch the vault back to it.`,
      });
      return null;
    }
    return defaultBranch;
  }

  /**
   * Only Eva rebases the vault, so an open rebase is one that a crash or a timeout left behind.
   * An abort resets the tracked files, so Eva refuses when one has an edit (lesson 22).
   */
  private async abortLeftoverRebase(): Promise<boolean> {
    const edited = (await this.git.statusEntries())
      .filter((entry) => !unmergedCodes.has(entry.code) && "MDT".includes(entry.code[1] ?? " "))
      .map((entry) => entry.path);
    if (edited.length > 0) {
      this.state.update({
        status: "error",
        lastError: `A rebase is still open in the vault, and these files changed since: ${edited.join(", ")}. Finish or abort it by hand.`,
      });
      return false;
    }
    const abort = await this.git.run(["rebase", "--abort"], localTimeoutMs);
    if (abort.exitCode !== 0) {
      this.state.update({
        status: "error",
        lastError: `A rebase is still open in the vault, and git rebase --abort failed: ${firstLine(abort)}`,
      });
      return false;
    }
    this.options.logger?.log("warn", "Eva aborted a rebase that was left open in the vault.");
    return true;
  }

  private rebaseInProgress(): boolean {
    const gitFolder = join(this.options.vaultPath, ".git");
    return pathExists(join(gitFolder, "rebase-merge")) || pathExists(join(gitFolder, "rebase-apply"));
  }

  private async defaultBranch(current: string): Promise<string> {
    const known = await this.originHead();
    if (known !== null) return known;
    // A vault made by hand has no origin/HEAD. Only the remote knows its default branch: a guess
    // could sync main on one machine and master on another (#505). Once the answer is stored,
    // this network step never runs again; offline, it fails as the fetch after it would.
    await this.git.run(["remote", "set-head", "origin", "--auto"], networkTimeoutMs);
    const asked = await this.originHead();
    if (asked !== null) return asked;
    // Offline, the remote's main, then its master. Never the upstream of the current branch: any
    // branch with an upstream would then pass the check.
    for (const candidate of ["main", "master"]) {
      const found = await this.git.run(
        ["rev-parse", "--verify", "-q", `refs/remotes/origin/${candidate}`],
        localTimeoutMs,
      );
      if (found.exitCode === 0) return candidate;
    }
    // With no remote, nothing tells main from master, and a skip would ask for a main that does not exist.
    const remote = await this.git.run(["remote", "get-url", "origin"], localTimeoutMs);
    if (remote.exitCode !== 0 && (current === "main" || current === "master")) return current;
    return "main";
  }

  private async originHead(): Promise<string | null> {
    const head = await this.git.run(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], localTimeoutMs);
    const name = head.stdout.trim();
    return head.exitCode === 0 && name.startsWith("origin/") ? name.slice("origin/".length) : null;
  }

  async remoteBranchKnown(branch: string): Promise<boolean> {
    return (
      (await this.git.run(["rev-parse", "--verify", "--quiet", `origin/${branch}`], localTimeoutMs)).exitCode === 0
    );
  }

  async hasUnpushedMerge(branch: string): Promise<boolean> {
    const count = await this.git.run(["rev-list", "--merges", "--count", `origin/${branch}..HEAD`], localTimeoutMs);
    return count.exitCode === 0 && count.stdout.trim() !== "0";
  }

  async hasUnpushedCommits(branch: string): Promise<boolean> {
    const count = await this.git.run(["rev-list", "--count", `origin/${branch}..HEAD`], localTimeoutMs);
    return count.exitCode !== 0 || count.stdout.trim() !== "0";
  }
}

function pathExists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}
