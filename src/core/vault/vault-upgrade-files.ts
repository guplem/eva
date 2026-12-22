/**
 * The working files of a vault upgrade (#773): the inventory, the report and the list of the
 * git-ignored moves. They live in the vault's scratch folder, and Eva keeps a copy on this computer.
 * The git-ignored files are in no commit, so only these files can bring them back.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { readTextTolerant, writeFileAtomic } from "../../shared/files.ts";
import type { GitResult } from "./vault-git.ts";

/** Folders that the inventory leaves out: temporary files, and the clones with their own git. */
const outOfInventory = /^(\.git\/|\.eva\/scratch\/|Scratch\/|Projects\/[^/]+\/repos\/)/;

/** The folder of the upgrade's working files, inside the vault's ignored scratch folder, so the chat can write there freely. */
export function upgradeFolder(vaultPath: string): string {
  return join(vaultPath, ".eva", "scratch", "vault-upgrade");
}

/** The list of the git-ignored files that the skill moved, one "<from>\t<to>" line each, so drop and undo move them back. */
export function ignoredMovesPath(vaultPath: string, version: number): string {
  return join(upgradeFolder(vaultPath), `v${String(version)}-ignored-moves.tsv`);
}

/** The working files of an upgrade in the scratch folder, which Eva also keeps on this computer. */
function workingFiles(vaultPath: string, version: number): string[] {
  const folder = upgradeFolder(vaultPath);
  return ["inventory.tsv", "report.md", "ignored-moves.tsv"].map((name) => join(folder, `v${String(version)}-${name}`));
}

export interface VaultUpgradeFilesOptions {
  readonly vaultPath: string;
  /** The folder of Eva's copies on this computer, by backup tag. */
  readonly stateFolder: string;
  /** Runs one git command in the vault. A failure stops the upgrade, and [what] names the step. */
  readonly git: (arguments_: readonly string[], what: string) => Promise<GitResult>;
}

/** Writes the inventory of an upgrade, keeps the working files, and moves the git-ignored files back. */
export class VaultUpgradeFiles {
  private readonly options: VaultUpgradeFilesOptions;

  constructor(options: VaultUpgradeFilesOptions) {
    this.options = options;
  }

  /**
   * Every file of the vault folder with its git blob hash: tracked, untracked, and ignored ones,
   * since a git-ignored file, such as a `.env`, does not follow a `git mv` of the other files. An
   * ignored folder counts as one entry, with no hash.
   */
  async writeInventory(version: number): Promise<{ path: string; summary: string }> {
    const lines = ["kind\thash\tpath"];
    const tracked = await this.options.git(["ls-files", "-s", "-z"], "list the tracked files");
    let trackedCount = 0;
    for (const entry of tracked.stdout.split("\0")) {
      const [info = "", path = ""] = entry.split("\t");
      if (path === "" || outOfInventory.test(path)) continue;
      lines.push(`tracked\t${info.split(" ")[1] ?? ""}\t${path}`);
      trackedCount += 1;
    }
    const counts = { untracked: 0, ignored: 0 };
    for (const kind of ["untracked", "ignored"] as const) {
      const listed = await this.options.git(
        ["ls-files", "-o", "--exclude-standard", ...(kind === "ignored" ? ["-i", "--directory"] : []), "-z"],
        `list the ${kind} files`,
      );
      for (const path of listed.stdout.split("\0")) {
        if (path === "" || outOfInventory.test(path)) continue;
        lines.push(`${kind}\t${path.endsWith("/") ? "-" : this.blobHash(path)}\t${path}`);
        counts[kind] += 1;
      }
    }
    const folder = upgradeFolder(this.options.vaultPath);
    mkdirSync(folder, { recursive: true });
    const path = join(folder, `v${String(version)}-inventory.tsv`);
    writeFileAtomic(path, `${lines.join("\n")}\n`);
    return {
      path,
      summary: `${String(trackedCount)} tracked, ${String(counts.untracked)} untracked and ${String(counts.ignored)} ignored`,
    };
  }

  /** The hash that git gives the file, so a tracked and an untracked copy compare. "-" when Eva cannot read it. */
  blobHash(relativePath: string): string {
    try {
      const path = join(this.options.vaultPath, relativePath);
      if (!statSync(path).isFile()) return "-";
      const bytes = readFileSync(path);
      return createHash("sha1")
        .update(`blob ${String(bytes.length)}\0`)
        .update(bytes)
        .digest("hex");
    } catch {
      return "-";
    }
  }

  /**
   * Keeps Eva's copy of the working files of an upgrade on this computer, by backup tag: the scratch
   * folder empties after a week, and undo needs the list of the git-ignored moves later.
   */
  keepCopies(version: number, tag: string): void {
    const folder = join(this.options.stateFolder, tag);
    try {
      mkdirSync(folder, { recursive: true });
      for (const path of workingFiles(this.options.vaultPath, version)) {
        const text = readTextTolerant(path);
        if (text !== null) writeFileAtomic(join(folder, basename(path)), text);
      }
    } catch {
      // The scratch folder still holds them, and undo names what it cannot find.
    }
  }

  /**
   * Moves each git-ignored file back to its old place, from the list that the skill wrote, or Eva's
   * copy of it. A file that cannot go back is named, so the person can move it. With no list, the
   * inventory names the git-ignored files that are no longer at their place.
   */
  moveIgnoredBack(version: number, tag: string | null): string {
    const { vaultPath, stateFolder } = this.options;
    const name = basename(ignoredMovesPath(vaultPath, version));
    const kept = tag === null ? null : join(stateFolder, tag, name);
    const listPath = [ignoredMovesPath(vaultPath, version), kept].find(
      (path): path is string => path !== null && existsSync(path),
    );
    if (listPath === undefined) return this.missingIgnored(version, tag);
    const text = readTextTolerant(listPath) ?? "";
    const left: string[] = [];
    let moved = 0;
    for (const line of text.split("\n")) {
      const [from = "", to = ""] = line.split("\t").map((part) => part.trim());
      if (from === "" || to === "") continue;
      const source = join(vaultPath, to);
      const target = join(vaultPath, from);
      try {
        if (!existsSync(source) || existsSync(target)) throw new Error("not movable");
        mkdirSync(dirname(target), { recursive: true });
        renameSync(source, target);
        moved += 1;
      } catch {
        left.push(`${to} (was ${from})`);
      }
    }
    for (const path of [ignoredMovesPath(vaultPath, version), kept]) if (path !== null) rmSync(path, { force: true });
    return [
      moved > 0 ? `${String(moved)} git-ignored ${moved === 1 ? "file is" : "files are"} back at the old place.` : "",
      left.length > 0 ? `Move these git-ignored files back by hand: ${left.join(", ")}.` : "",
    ]
      .filter((part) => part !== "")
      .join(" ");
  }

  /** With no list of the git-ignored moves: each ignored file of the inventory that is not at its place. */
  private missingIgnored(version: number, tag: string | null): string {
    const { vaultPath, stateFolder } = this.options;
    const name = `v${String(version)}-inventory.tsv`;
    const inventory = [join(upgradeFolder(vaultPath), name), tag === null ? null : join(stateFolder, tag, name)]
      .map((path) => (path === null ? null : readTextTolerant(path)))
      .find((text): text is string => text !== null);
    if (inventory === undefined)
      return "Some git-ignored files may need to move back: Eva has no list of the ones that the upgrade moved. Check the report of the upgrade.";
    const gone = inventory
      .split("\n")
      .map((line) => line.split("\t"))
      .filter(([kind, , path = ""]) => kind === "ignored" && path !== "" && !existsSync(join(vaultPath, path)))
      .map(([, , path = ""]) => path);
    return gone.length === 0 ? "" : `These git-ignored files may need to move back: ${gone.join(", ")}.`;
  }
}
