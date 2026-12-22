import { encryptedState } from "./vault-crypto.ts";
import { maxScannedFileBytes } from "./vault-commit-rules.ts";
import type { VaultBranches } from "./vault-branches.ts";
import type { SecretFileGuard, VaultCommits } from "./vault-commits.ts";
import { localTimeoutMs, type VaultGit } from "./vault-git.ts";
import { plainSecretsIn } from "./plain-secrets.ts";
import type { SyncState } from "./vault-sync-state.ts";

/** The commits of one path that the check of the remote history reads, so a long history stays fast (#1110). */
const maxHistoryCommits = 50;

export interface CommitSecretsOptions {
  readonly git: VaultGit;
  readonly state: SyncState;
  readonly branches: VaultBranches;
  readonly commits: VaultCommits;
  readonly secrets?: SecretFileGuard | undefined;
}

/** The plain secrets in the commits of the vault: an unpushed one never reaches the remote, and an old one gets named. */
export class CommitSecrets {
  private readonly options: CommitSecretsOptions;
  private readonly git: VaultGit;
  private readonly state: SyncState;
  private readonly branches: VaultBranches;
  private readonly commits: VaultCommits;

  constructor(options: CommitSecretsOptions) {
    this.options = options;
    this.git = options.git;
    this.state = options.state;
    this.branches = options.branches;
    this.commits = options.commits;
  }

  /**
   * An agent can commit a plain secret by itself, and Eva's own `git add` reads the files again after
   * she encrypts them (#707). So before a push, each file of the unpushed commits that the list
   * matches must be encrypted. When one is plain, Eva takes back the unpushed commits, keeps their
   * files, and commits them again: the new commit encrypts them. An unpushed merge cannot be taken
   * back that way, so then she stops the push and says why. False when the push must not run.
   */
  async encryptUnpushedSecrets(branch: string): Promise<boolean> {
    const secrets = this.options.secrets;
    if (secrets === undefined) return true;
    const plain = await this.plainUnpushedSecrets(branch, secrets);
    if (plain === null) {
      this.state.update({
        status: "error",
        lastError: "Eva could not check the unpushed commits for secrets, so she did not push.",
      });
      return false;
    }
    if (plain.length === 0) return true;
    const stop = (detail: string): false => {
      this.state.update({
        status: "error",
        lastError: `A commit that is not pushed yet holds ${plain.join(", ")} in plain text. ${detail}`,
      });
      return false;
    };
    if (await this.branches.hasUnpushedMerge(branch))
      return stop("Eva did not push. Remove the file from that commit, or ask for help.");
    // Before the first push there is no remote commit to go back to, so the branch starts again.
    const reset = (await this.branches.remoteBranchKnown(branch))
      ? await this.git.run(["reset", "-q", "--soft", `origin/${branch}`], localTimeoutMs)
      : await this.git.run(["update-ref", "-d", "HEAD"], localTimeoutMs);
    if (reset.exitCode !== 0) return stop("Eva did not push.");
    if (!(await this.commits.commitChanges(await this.git.statusEntries()))) return false;
    if ((await this.plainUnpushedSecrets(branch, secrets))?.length !== 0) return stop("Eva did not push.");
    return true;
  }

  /**
   * Each plain secret file in any unpushed commit, not only in HEAD: a push sends every commit, and
   * a later commit can hold the same file encrypted. Null when git cannot say, so the push waits.
   */
  private async plainUnpushedSecrets(branch: string, secrets: SecretFileGuard): Promise<string[] | null> {
    // Before the first push, the remote has no branch yet, so every commit is unpushed.
    const remoteKnown = await this.branches.remoteBranchKnown(branch);
    return plainSecretsIn(
      (args) => this.git.run(args, localTimeoutMs),
      remoteKnown ? `origin/${branch}..HEAD` : "HEAD",
      (path, bytes) => secrets.isPlainSecret(path, bytes),
      // A file that the remote holds as it is, such as one that a merge brings in, leaks nothing new.
      (commit, path) =>
        remoteKnown ? this.sameBlob(`${commit}:${path}`, `origin/${branch}:${path}`) : Promise.resolve(false),
    );
  }

  private async sameBlob(first: string, second: string): Promise<boolean> {
    const ids = await Promise.all(
      [first, second].map((name) => this.git.run(["rev-parse", "--verify", "--quiet", name], localTimeoutMs)),
    );
    return ids.every((id) => id.exitCode === 0) && ids[0]?.stdout.trim() === ids[1]?.stdout.trim();
  }

  /**
   * The paths whose history on the remote branch holds a plain version (#1110). A version only in
   * unpushed commits does not count: the push check takes it out first. Null when git cannot say.
   */
  async plainOnRemote(paths: readonly string[]): Promise<string[] | null> {
    const branch = await this.branches.mainBranch();
    const known = await this.git.run(["rev-parse", "--verify", "--quiet", `origin/${branch}`], localTimeoutMs);
    // A timeout or a failed start is no answer: the check must not say "no" when it cannot see.
    if (known.exitCode < 0) return null;
    if (known.exitCode !== 0) return [];
    const found: string[] = [];
    for (const path of paths) {
      const log = await this.git.run(
        ["log", "--full-history", "--format=%H", "-n", String(maxHistoryCommits), `origin/${branch}`, "--", path],
        localTimeoutMs,
      );
      if (log.exitCode !== 0) return null;
      for (const commit of log.stdout.split("\n").filter((line) => line !== "")) {
        const listed = await this.git.run(["ls-tree", "-l", commit, "--", path], localTimeoutMs);
        if (listed.exitCode !== 0) return null;
        // A commit that deletes the path holds no version of it. A line is "<mode> <type> <id> <size>\t<path>".
        const [, , blob = "", size = "0"] = listed.stdout.trim().split(/\s+/);
        if (blob === "") continue;
        // A large version is not read whole while the sync waits: it counts as plain, the safe side.
        if (Number(size) > maxScannedFileBytes) {
          found.push(path);
          break;
        }
        const shown = await this.git.run(["cat-file", "blob", blob], localTimeoutMs);
        if (shown.exitCode !== 0) return null;
        // An empty version holds no secret.
        if (shown.stdout.trim() === "") continue;
        if (encryptedState(new TextEncoder().encode(shown.stdout)) === "plain") {
          found.push(path);
          break;
        }
      }
    }
    return found;
  }
}
