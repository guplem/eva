import { rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { EvaError, isEvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import { failureReason, type ProcessRunner } from "../../shared/process-runner.ts";

export interface VaultGitOptions {
  readonly vaultPath: string;
  readonly runner: ProcessRunner;
  /** The environment of every git process; Eva adds GIT_TERMINAL_PROMPT=0. */
  readonly environment: Readonly<Record<string, string>>;
  readonly logger?: Logger;
}

export const networkTimeoutMs = 60_000;

export const localTimeoutMs = 20_000;

/** The git commands that write a commit, and so need a name and an email. */
const committingCommands = new Set(["commit", "commit-tree", "merge", "rebase", "stash", "cherry-pick", "revert"]);

/** The same identity as the first commit of a new vault (vault-template.ts). */
const evaIdentity: Readonly<Record<string, string>> = {
  GIT_AUTHOR_NAME: "Eva",
  GIT_AUTHOR_EMAIL: "eva@localhost",
  GIT_COMMITTER_NAME: "Eva",
  GIT_COMMITTER_EMAIL: "eva@localhost",
};

/** The `git status --porcelain` codes of a path with a merge conflict. */
export const unmergedCodes: ReadonlySet<string> = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

/** An index.lock older than this is left over from a git that was stopped (#505). */
const staleIndexLockMs = 30 * 60_000;

/**
 * Paths go on stdin, never on the command line: Windows limits a command line to 32,767
 * characters, so a save of some hundred files would fail each time (#505). With
 * --pathspec-file-nul, git reads each path as it is, with no quoting.
 */
export const pathsOnStdin: readonly string[] = ["--pathspec-from-file=-", "--pathspec-file-nul"];

export interface GitResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface StatusEntry {
  readonly code: string;
  readonly path: string;
  /** The old path of a rename or copy that is staged already, such as after `git mv`. */
  readonly isStagedSource?: boolean;
}

/**
 * Runs git in the vault, with Eva's environment and identity. It has no queue of its own: the queue of
 * `VaultSync` makes the steps wait for each other.
 */
export class VaultGit {
  private readonly options: VaultGitOptions;
  private hasIdentity: boolean;

  constructor(options: VaultGitOptions) {
    this.options = options;
    this.hasIdentity = false;
  }

  async run(
    arguments_: readonly string[],
    timeoutMs: number,
    environment: Readonly<Record<string, string>> = {},
    stdin?: string,
  ): Promise<GitResult> {
    const identity = committingCommands.has(arguments_[0] ?? "") ? await this.identityEnvironment() : {};
    try {
      return await this.options.runner.run(["git", ...arguments_], {
        cwd: this.options.vaultPath,
        ...(stdin === undefined ? {} : { stdin }),
        // Literal pathspecs: a note named "n*.md" must never match "nb.md".
        environment: {
          ...this.options.environment,
          ...identity,
          ...environment,
          GIT_TERMINAL_PROMPT: "0",
          GIT_LITERAL_PATHSPECS: "1",
        },
        timeoutMs,
      });
    } catch (error) {
      const reason = isEvaError(error) ? error.message : String(error);
      return { exitCode: -1, stdout: "", stderr: reason };
    }
  }

  /**
   * A new machine often has no git name or email, and its host name gives git no email to guess,
   * so every commit would fail. Then Eva commits as herself; the person's own identity always wins.
   */
  private async identityEnvironment(): Promise<Readonly<Record<string, string>>> {
    // Only a found identity is kept: one that the person sets later, while Eva runs, then wins.
    if (this.hasIdentity) return {};
    try {
      const result = await this.options.runner.run(["git", "var", "GIT_COMMITTER_IDENT"], {
        cwd: this.options.vaultPath,
        environment: { ...this.options.environment, GIT_TERMINAL_PROMPT: "0" },
        timeoutMs: localTimeoutMs,
      });
      this.hasIdentity = result.exitCode === 0;
    } catch {
      // git could not start: the commit itself then reports the problem.
      return {};
    }
    return this.hasIdentity ? {} : evaIdentity;
  }

  /**
   * Every change of the vault. Throws `git_failed` when git cannot tell: an empty list would mean a vault with no
   * change, so a save would say "ok" and an abort of a rebase would drop the edits (#1511).
   */
  async statusEntries(): Promise<StatusEntry[]> {
    // No index refresh, so no index.lock: a timeout kill would leave the lock (lesson 81).
    const status = await this.run(
      ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all"],
      localTimeoutMs,
    );
    if (status.exitCode !== 0) throw new EvaError("git_failed", `git status failed: ${firstLine(status)}`);
    const fields = status.stdout.split("\0").filter((field) => field.length > 0);
    const entries: StatusEntry[] = [];
    for (let index = 0; index < fields.length; index += 1) {
      const field = fields[index] ?? "";
      const code = field.slice(0, 2);
      entries.push({ code, path: field.slice(3) });
      // A rename or copy entry is followed by its source path, which the commit needs too.
      if (code.startsWith("R") || code.startsWith("C")) {
        index += 1;
        const source = fields[index];
        if (source !== undefined) entries.push({ code, path: source, isStagedSource: true });
      }
    }
    return entries;
  }

  /**
   * A git that a timeout or a power loss stopped leaves `.git/index.lock` behind (lesson 81).
   * Each later step that writes the index then fails, and /sync cannot fix it from a phone.
   * The age alone tells an old lock from a live one. A person's `git commit` holds the lock while
   * its editor is open, so an editor left open for 30 minutes loses the lock, and that commit fails.
   * The person can commit again. A lock that stays for good stops each sync with no fix from a phone.
   */
  removeStaleIndexLock(): void {
    const lock = join(this.options.vaultPath, ".git", "index.lock");
    try {
      // The file time comes from the real clock, so the age does too, not from the `now` seam.
      if (Date.now() - statSync(lock).mtimeMs < staleIndexLockMs) return;
      rmSync(lock, { force: true });
      this.options.logger?.log("warn", "Eva removed a stale index.lock from the vault.");
    } catch {
      // No lock, or Windows still holds it open: the git step then reports the problem.
    }
  }
}

export function unmergedPaths(entries: readonly StatusEntry[]): string[] {
  return entries.filter((entry) => unmergedCodes.has(entry.code)).map((entry) => entry.path);
}

/** The first line of the reason why a git command failed. It is never empty. */
export function firstLine(result: GitResult): string {
  return (
    failureReason(result, "git")
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ""
  );
}
