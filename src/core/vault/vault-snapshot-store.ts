import { lstatSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { join, posix, sep } from "node:path";
import { EvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import { keepsOldScratch, scratchFolders } from "../files/vault-files.ts";
import { isProjectFileOfEva, isScratchFile, withheldReason } from "./vault-commit-rules.ts";
import type { SecretFileGuard } from "./vault-commits.ts";
import { firstLine, localTimeoutMs, pathsOnStdin, type StatusEntry, type VaultGit } from "./vault-git.ts";
import {
  changedLeftOut,
  parseDiffTree,
  parseSnapshotCommit,
  planUndo,
  previewOf,
  sessionRefPrefix,
  snapshotMessage,
  snapshotRefRoot,
  unreadableOid,
  type AnswerChanges,
  type LeftOutFile,
  type UndoAnswer,
  type UndoPlan,
  type UndoPreview,
} from "./vault-snapshots.ts";

/** A snapshot lists at most this many scratch files: they are files of a chat, and Eva empties the folders each week. */
const maxScratchFiles = 1_000;

export interface VaultSnapshotStoreOptions {
  readonly vaultPath: string;
  readonly git: VaultGit;
  readonly secrets?: SecretFileGuard | undefined;
  readonly logger?: Logger | undefined;
}

/** The snapshots of the vault before and after each answer, in the vault's git, and the undo of an answer. */
export class VaultSnapshotStore {
  private readonly options: VaultSnapshotStoreOptions;
  private readonly git: VaultGit;

  constructor(options: VaultSnapshotStoreOptions) {
    this.options = options;
    this.git = options.git;
  }

  /**
   * Saves the files of the vault as a commit with no parent under `ref`, for the undo of a retry
   * (#525). A temporary index builds the tree, so the real index never changes. Scratch files and
   * withheld files stay out, as in a commit; the message lists them. False when git failed.
   */
  async snapshot(ref: string): Promise<boolean> {
    const leftOut = new Map<string, LeftOutFile>();
    const paths: string[] = [];
    // A snapshot holds a secret only encrypted, as a commit does (#707).
    const prepare = this.options.secrets?.round() ?? null;
    const oldScratch = keepsOldScratch(this.options.vaultPath);
    let entries: StatusEntry[];
    try {
      entries = await this.git.statusEntries();
    } catch (error) {
      // Without the list, the snapshot would miss the changes, and an undo would then restore old text.
      return this.logSnapshotFailure("status", error instanceof Error ? error.message : String(error));
    }
    for (const { path } of entries) {
      // A folder entry is a repository inside the vault, which a commit does not take either.
      if (path.endsWith("/")) continue;
      if (isProjectFileOfEva(this.options.vaultPath, path)) continue;
      if (
        !isScratchFile(this.options.vaultPath, path, oldScratch) &&
        withheldReason(this.options.vaultPath, path, prepare) === null
      )
        paths.push(path);
      else this.addLeftOut(leftOut, path);
    }
    for (const path of this.scratchFiles()) this.addLeftOut(leftOut, path);
    const indexFile = join(this.options.vaultPath, ".git", "eva-snapshot-index");
    const environment = { GIT_INDEX_FILE: indexFile };
    rmSync(indexFile, { force: true });
    try {
      const head = await this.git.run(["read-tree", "HEAD"], localTimeoutMs, environment);
      // A vault with no commit yet has no HEAD.
      if (head.exitCode !== 0 && !(await this.snapshotStep(["read-tree", "--empty"], environment))) return false;
      if (
        paths.length > 0 &&
        !(await this.snapshotStep(
          ["update-index", "--add", "--remove", "-z", "--stdin"],
          environment,
          paths.join("\0"),
        ))
      )
        return false;
      const tree = await this.git.run(["write-tree"], localTimeoutMs, environment);
      if (tree.exitCode !== 0) return this.logSnapshotFailure("write-tree", firstLine(tree));
      const commit = await this.git.run(
        ["commit-tree", tree.stdout.trim(), "-F", "-"],
        localTimeoutMs,
        {},
        snapshotMessage([...leftOut.values()]),
      );
      if (commit.exitCode !== 0) return this.logSnapshotFailure("commit-tree", firstLine(commit));
      return await this.snapshotStep(["update-ref", ref, commit.stdout.trim()], {});
    } finally {
      rmSync(indexFile, { force: true });
    }
  }

  /**
   * The files that exist after an answer and changed since the snapshot before it, for the check
   * of widget data (#692). Null when a snapshot is missing, such as one that failed.
   */
  async changedFiles(before: string, after: string): Promise<string[] | null> {
    const listed = await this.git.run(["for-each-ref", "--format=%(refname)", before, after], localTimeoutMs);
    const refs = new Set(listed.stdout.split("\n").map((line) => line.trim()));
    if (listed.exitCode !== 0 || !refs.has(before) || !refs.has(after)) return null;
    const diff = await this.git.run(["diff-tree", "-r", "-z", "--no-renames", before, after], localTimeoutMs);
    if (diff.exitCode !== 0) return null;
    return parseDiffTree(diff.stdout)
      .filter((change) => change.afterOid !== null)
      .map((change) => change.path);
  }

  /** What an undo of these answers, oldest first, would do now. */
  async undoPreview(answers: readonly UndoAnswer[]): Promise<UndoPreview> {
    return previewOf(await this.undoPlan(answers));
  }

  /**
   * Restores the files that these answers changed, oldest first, to their state before the
   * answers. It writes only the files: the index and the history stay. The save after it commits
   * the result. Throws `git_failed` when a file could not be restored.
   */
  async undo(answers: readonly UndoAnswer[]): Promise<UndoPreview> {
    const plan = await this.undoPlan(answers);
    const bySource = new Map<string, string[]>();
    const removed: string[] = [];
    for (const { path, source } of plan.restore) {
      if (source === null) removed.push(path);
      else bySource.set(source, [...(bySource.get(source) ?? []), path]);
    }
    for (const [source, paths] of bySource) {
      // git writes each file through its filters, so line endings stay as on this machine.
      const restored = await this.git.run(
        ["restore", `--source=${source}`, "--worktree", ...pathsOnStdin],
        localTimeoutMs,
        {},
        paths.join("\0"),
      );
      if (restored.exitCode !== 0)
        throw new EvaError("git_failed", `Eva could not restore the files: ${firstLine(restored)}`);
    }
    // Last: a failed restore above then leaves every new file in place.
    for (const path of removed) {
      try {
        rmSync(join(this.options.vaultPath, path), { force: true });
      } catch (error) {
        throw new EvaError("git_failed", `Eva could not delete ${path}: ${String(error)}`);
      }
      this.removeEmptyFolders(posix.dirname(path));
    }
    return previewOf(plan);
  }

  /** Deletes the snapshots of a deleted chat, but those in `keep`, which a moved turn still names (issue 647). */
  async deleteSnapshots(sessionId: string, keep: ReadonlySet<string> = new Set()): Promise<void> {
    const listed = await this.git.run(
      ["for-each-ref", "--format=%(refname)", sessionRefPrefix(sessionId)],
      localTimeoutMs,
    );
    const refs = listed.stdout.split("\n").filter((line) => line.trim().length > 0 && !keep.has(line.trim()));
    if (listed.exitCode !== 0 || refs.length === 0) return;
    await this.snapshotStep(["update-ref", "--stdin"], {}, refs.map((ref) => `delete ${ref}\n`).join(""));
  }

  /** The changes of each answer with both snapshots, and the plan from the files as they are now. */
  private async undoPlan(answers: readonly UndoAnswer[]): Promise<UndoPlan> {
    const changes: AnswerChanges[] = [];
    // One listing first: a turn from before the snapshots, or one whose snapshot failed, adds
    // nothing, and must cost no git process.
    const listed = await this.git.run(["for-each-ref", "--format=%(refname)", snapshotRefRoot], localTimeoutMs);
    const refs = new Set(listed.stdout.split("\n").map((line) => line.trim()));
    for (const { before, after } of answers) {
      if (!refs.has(before) || !refs.has(after)) continue;
      const beforeCommit = await this.git.run(["cat-file", "commit", before], localTimeoutMs);
      const afterCommit = await this.git.run(["cat-file", "commit", after], localTimeoutMs);
      if (beforeCommit.exitCode !== 0 || afterCommit.exitCode !== 0) continue;
      const diff = await this.git.run(["diff-tree", "-r", "-z", "--no-renames", before, after], localTimeoutMs);
      if (diff.exitCode !== 0) throw new EvaError("git_failed", `git diff-tree failed: ${firstLine(diff)}`);
      changes.push({
        beforeCommit: before,
        changes: parseDiffTree(diff.stdout),
        leftOutChanged: changedLeftOut(
          parseSnapshotCommit(beforeCommit.stdout),
          parseSnapshotCommit(afterCommit.stdout),
        ),
      });
    }
    const paths = [...new Set(changes.flatMap((answer) => answer.changes.map((change) => change.path)))];
    return planUndo(changes, await this.currentObjects(paths));
  }

  /** The object id of each file as git would store it now, null for an absent file. */
  private async currentObjects(paths: readonly string[]): Promise<Map<string, string | null>> {
    const current = new Map<string, string | null>();
    const hashed: string[] = [];
    for (const path of paths) {
      const kind = fileKind(join(this.options.vaultPath, path));
      // hash-object reads one path per line, so a name with a line break cannot go through it.
      if (kind === "file" && !path.includes("\n")) hashed.push(path);
      else current.set(path, kind === "absent" ? null : unreadableOid);
    }
    if (hashed.length === 0) return current;
    const result = await this.git.run(["hash-object", "--stdin-paths"], localTimeoutMs, {}, `${hashed.join("\n")}\n`);
    if (result.exitCode !== 0) throw new EvaError("git_failed", `git hash-object failed: ${firstLine(result)}`);
    const oids = result.stdout.split("\n");
    for (const [index, path] of hashed.entries()) current.set(path, oids[index]?.trim() ?? unreadableOid);
    return current;
  }

  /** Removes the folders that an undone answer made and that are empty now, up to the vault root. */
  private removeEmptyFolders(folder: string): void {
    for (let current = folder; current !== "." && current !== "" && current !== "/"; current = posix.dirname(current)) {
      try {
        // rmdir removes only an empty folder.
        rmdirSync(join(this.options.vaultPath, current));
      } catch {
        return;
      }
    }
  }

  private addLeftOut(leftOut: Map<string, LeftOutFile>, path: string): void {
    try {
      const info = lstatSync(join(this.options.vaultPath, path));
      leftOut.set(path, { path, size: info.size, changedAt: Math.trunc(info.mtimeMs) });
    } catch {
      // A removed file is absent from the list, which tells the removal.
    }
  }

  /** The files in the scratch folders. The vault's .gitignore usually hides them from git status. */
  private scratchFiles(): string[] {
    return scratchFolders(this.options.vaultPath)
      .flatMap((root) => {
        try {
          return readdirSync(join(this.options.vaultPath, root), { recursive: true, encoding: "utf-8" })
            .map((name) => `${root}/${name.split(sep).join("/")}`)
            .filter((path) => fileKind(join(this.options.vaultPath, path)) === "file");
        } catch {
          return [];
        }
      })
      .slice(0, maxScratchFiles);
  }

  /** A failed snapshot only logs: the turn goes on, and its retry then offers no undo. */
  private async snapshotStep(
    arguments_: readonly string[],
    environment: Readonly<Record<string, string>>,
    stdin?: string,
  ): Promise<boolean> {
    const result = await this.git.run(arguments_, localTimeoutMs, environment, stdin);
    return result.exitCode === 0 || this.logSnapshotFailure(arguments_[0] ?? "", firstLine(result));
  }

  private logSnapshotFailure(name: string, reason: string): false {
    this.options.logger?.log("warn", "Eva could not save a snapshot of the vault.", {
      step: name,
      reason,
    });
    return false;
  }
}

/**
 * What is at a path, without following a link. A link is "other": hash-object reads its target,
 * not the link that git stores, so a link never matches and stays.
 */
function fileKind(path: string): "file" | "absent" | "other" {
  try {
    const info = lstatSync(path);
    return info.isFile() ? "file" : "other";
  } catch {
    return "absent";
  }
}
