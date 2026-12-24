/**
 * Eva keeps the vault in sync in her own code: pull before an
 * Assistant turn, commit and push after it, and an idle sweep. Nothing here ever
 * discards a change; a conflict stops the pushes and asks a person.
 */
import { isEvaError } from "../../shared/errors.ts";
import { VaultBranches } from "./vault-branches.ts";
import { CommitSecrets } from "./vault-commit-secrets.ts";
import { VaultCommits, type SecretFileGuard } from "./vault-commits.ts";
import { VaultConflicts, type ConflictResolution, type VaultConflictReport } from "./vault-conflicts.ts";
import {
  firstLine,
  localTimeoutMs,
  networkTimeoutMs,
  unmergedPaths,
  VaultGit,
  type GitResult,
  type VaultGitOptions,
} from "./vault-git.ts";
import { VaultMerge, type ConflictChoice } from "./vault-merge.ts";
import { VaultRemote } from "./vault-remote.ts";
import { VaultSnapshotStore } from "./vault-snapshot-store.ts";
import type { UndoAnswer, UndoPreview } from "./vault-snapshots.ts";
import { SyncState, type VaultSyncState } from "./vault-sync-state.ts";

export interface VaultSyncOptions extends VaultGitOptions {
  readonly now: () => Date;
  /** Hides secrets in `lastError`: git names the remote, and a remote address can hold a token. */
  readonly redact?: (text: string) => string;
  /** Encrypts the secret files before each commit and each snapshot (#707). Without it, Eva encrypts nothing. */
  readonly secrets?: SecretFileGuard;
}

/**
 * The sync of one vault. It owns the queue: each operation waits for the one before it. The parts hold the steps
 * and have no queue, so only an operation of this class may call them.
 */
export class VaultSync {
  private readonly options: VaultSyncOptions;
  private readonly git: VaultGit;
  private readonly state: SyncState;
  private readonly branches: VaultBranches;
  private readonly commits: VaultCommits;
  private readonly commitSecrets: CommitSecrets;
  private readonly remote: VaultRemote;
  private readonly noteConflicts: VaultConflicts;
  private readonly snapshots: VaultSnapshotStore;
  private queue: Promise<unknown>;
  /**
   * The pulls that fetched and brought the remote's commits into the files. A pull that skips its
   * fetch or its rebase can still end "ok", so "ok" alone proves no fresh vault (#529).
   */
  private freshPullCount: number;

  constructor(options: VaultSyncOptions) {
    const { vaultPath, now, logger, secrets } = options;
    this.options = options;
    this.queue = Promise.resolve();
    this.freshPullCount = 0;
    this.git = new VaultGit(options);
    this.state = new SyncState(options.redact);
    const shared = { vaultPath, now, logger, secrets, git: this.git, state: this.state };
    this.branches = new VaultBranches(shared);
    this.commits = new VaultCommits(shared);
    const merge = new VaultMerge(shared);
    const withCommits = { ...shared, branches: this.branches, commits: this.commits, merge };
    this.commitSecrets = new CommitSecrets(withCommits);
    this.remote = new VaultRemote({ ...withCommits, commitSecrets: this.commitSecrets });
    this.noteConflicts = new VaultConflicts({ ...withCommits, remote: this.remote });
    this.snapshots = new VaultSnapshotStore(shared);
  }

  get currentState(): VaultSyncState {
    return this.state.current;
  }

  get freshPulls(): number {
    return this.freshPullCount;
  }

  /** Brings the remote's commits in, before an Assistant turn. Local edits survive (autostash). */
  pull(): Promise<VaultSyncState> {
    return this.syncStep(async () => {
      const branch = await this.branches.checkedDefaultBranch();
      if (branch === null) return this.state.current;
      const unmerged = unmergedPaths(await this.git.statusEntries());
      if (unmerged.length > 0) return this.remote.reportConflictMarkers(unmerged);
      // A merge has no autostash, so an edit that is not committed could block it. The next
      // save commits that edit first, then merges.
      if (await this.branches.hasUnpushedMerge(branch)) return this.state.current;
      const fetched = await this.git.run(["fetch", "-q", "origin", branch], networkTimeoutMs);
      if (fetched.exitCode !== 0)
        return this.state.update({ status: "offline", lastError: `Could not reach the remote: ${firstLine(fetched)}` });
      if (await this.remote.rebaseOnto(branch, { canMerge: false })) this.freshPullCount += 1;
      return this.state.current;
    });
  }

  /** Commits every change, then pushes. Called after each Assistant turn and by the idle sweep. */
  save(): Promise<VaultSyncState> {
    return this.syncStep(async () => {
      const branch = await this.branches.checkedDefaultBranch();
      if (branch === null) return this.state.current;
      return this.remote.commitAndPush(branch);
    });
  }

  /** The notes that conflict now, from git itself, so the list survives a restart. */
  conflicts(): Promise<VaultConflictReport> {
    return this.serialize(() =>
      this.noteConflicts.report().catch((error: unknown) => {
        if (!isEvaError(error, "git_failed")) throw error;
        // Only an open conflict turns a failed read into an error: a clean vault raises no alert.
        const reported = this.state.current.status === "conflict" ? this.reportGitFailure(error) : this.state.current;
        return { state: reported, conflicts: [] };
      }),
    );
  }

  /** Applies a person's pick for one note. After the last note, Eva commits the result and pushes. */
  resolve(path: string, choice: ConflictChoice): Promise<ConflictResolution> {
    return this.serialize(() =>
      this.noteConflicts.resolve(path, choice).catch((error: unknown) => ({
        state: this.reportGitFailure(error),
        conflicts: [],
        found: false,
      })),
    );
  }

  /**
   * Runs an edit of Eva's own, such as the last location, between two sync steps. A pull or a
   * save moves and merges the files, so a write during one could get lost.
   */
  exclusive<Result>(work: () => Result): Promise<Result> {
    return this.serialize(() => Promise.resolve().then(work));
  }

  /**
   * Runs one git step in the vault, with Eva's environment and identity, for the steps of a vault
   * upgrade (#773). Call it inside `exclusive` when a sync step must not run between two steps.
   */
  runGit(arguments_: readonly string[], timeoutMs: number = localTimeoutMs): Promise<GitResult> {
    return this.git.run(arguments_, timeoutMs);
  }

  /** True for a file that the secret list matches and that is not encrypted: it must never reach the remote. */
  isPlainSecret(relativePath: string, bytes: Uint8Array): boolean {
    return this.options.secrets?.isPlainSecret(relativePath, bytes) ?? false;
  }

  /** The paths whose history on the remote branch holds a plain version (#1110). Null when git cannot say. */
  plainOnRemote(paths: readonly string[]): Promise<string[] | null> {
    return this.serialize(() => this.commitSecrets.plainOnRemote(paths));
  }

  /** The branch that Eva syncs. */
  mainBranch(): Promise<string> {
    return this.serialize(() => this.branches.mainBranch());
  }

  /**
   * Commits every change on the current branch, with Eva's secret scan and encryption, and pushes
   * nothing. The vault upgrade commits the notes that other chats wrote meanwhile with it (#773).
   * False when the commit failed.
   */
  commitAll(message: string): Promise<boolean> {
    return this.serialize(async () => {
      try {
        return await this.commits.commitChanges(await this.git.statusEntries(), false, message);
      } catch (error) {
        this.reportGitFailure(error);
        return false;
      }
    });
  }

  /** Encrypts each plain secret file now, with no commit, such as when the person adds a pattern (#707). */
  encryptSecrets(): Promise<void> {
    return this.serialize(() => this.commits.encryptSecrets());
  }

  /** Saves the files of the vault as a commit under `ref`, for the undo of a retry (#525). False when git failed. */
  snapshot(ref: string): Promise<boolean> {
    return this.serialize(() => this.snapshots.snapshot(ref));
  }

  /** The files that exist after an answer and changed since the snapshot before it (#692). Null when a snapshot is missing. */
  changedFiles(before: string, after: string): Promise<string[] | null> {
    return this.serialize(() => this.snapshots.changedFiles(before, after));
  }

  /** What an undo of these answers, oldest first, would do now. */
  undoPreview(answers: readonly UndoAnswer[]): Promise<UndoPreview> {
    return this.serialize(() => this.snapshots.undoPreview(answers));
  }

  /**
   * Restores the files that these answers changed, oldest first, to their state before the answers.
   * Throws `git_failed` when a file could not be restored.
   */
  undo(answers: readonly UndoAnswer[]): Promise<UndoPreview> {
    return this.serialize(() => this.snapshots.undo(answers));
  }

  /** Deletes the snapshots of a deleted chat, but those in `keep`, which a moved turn still names (issue 647). */
  deleteSnapshots(sessionId: string, keep: ReadonlySet<string> = new Set()): Promise<void> {
    return this.serialize(() => this.snapshots.deleteSnapshots(sessionId, keep));
  }

  /** A step whose answer is the state: a git that cannot tell the changes makes it an error, never "ok". */
  private syncStep(operation: () => Promise<VaultSyncState>): Promise<VaultSyncState> {
    return this.serialize(() => operation().catch((error: unknown) => this.reportGitFailure(error)));
  }

  /** Throws any other error again. */
  private reportGitFailure(error: unknown): VaultSyncState {
    if (!isEvaError(error, "git_failed")) throw error;
    return this.state.update({ status: "error", lastError: error.message });
  }

  private serialize<Result>(operation: () => Promise<Result>): Promise<Result> {
    const run = (): Promise<Result> => {
      this.git.removeStaleIndexLock();
      return operation();
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
