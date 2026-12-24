import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultBranches } from "../../../../src/core/vault/vault-branches.ts";
import { VaultGit } from "../../../../src/core/vault/vault-git.ts";
import { upgradeBranch } from "../../../../src/core/vault/vault-structure.ts";
import { SyncState } from "../../../../src/core/vault/vault-sync-state.ts";
import { fakeGit, type FakeGit, type GitAnswer } from "../../../support/fake-git.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-branches-"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function create(answers: Readonly<Record<string, GitAnswer>>): {
  branches: VaultBranches;
  state: SyncState;
  git: FakeGit;
} {
  const git = fakeGit(answers);
  const state = new SyncState();
  const vaultGit = new VaultGit({ vaultPath: vault, runner: git.runner, environment: {} });
  return { branches: new VaultBranches({ vaultPath: vault, git: vaultGit, state }), state, git };
}

const onMain = { "symbolic-ref": { stdout: "origin/main\n" } };

describe("checkedDefaultBranch", () => {
  test("gives the remote's default branch when the vault is on it", async () => {
    const { branches, state } = create({ ...onMain, "rev-parse --abbrev-ref": { stdout: "main\n" } });
    expect(await branches.checkedDefaultBranch()).toBe("main");
    expect(await branches.mainBranch()).toBe("main");
    expect(state.current.status).toBe("ok");
  });

  test("gives null and the reason on another branch, and pauses on the branch of an upgrade", async () => {
    const other = create({ ...onMain, "rev-parse --abbrev-ref": { stdout: "draft\n" } });
    expect(await other.branches.checkedDefaultBranch()).toBeNull();
    expect(other.state.current).toMatchObject({ status: "skipped" });
    const upgrade = create({ ...onMain, "rev-parse --abbrev-ref": { stdout: `${upgradeBranch(3)}\n` } });
    expect(await upgrade.branches.checkedDefaultBranch()).toBeNull();
    expect(upgrade.state.current).toMatchObject({ status: "paused" });
  });

  test("aborts a rebase that a crash left, but not over an edited file", async () => {
    mkdirSync(join(vault, ".git", "rebase-merge"), { recursive: true });
    const clean = create({ ...onMain, "rev-parse --abbrev-ref": { stdout: "main\n" } });
    expect(await clean.branches.checkedDefaultBranch()).toBe("main");
    expect(clean.git.calls.map((call) => call.command)).toContain("rebase --abort");
    const edited = create({ "--no-optional-locks status": { stdout: " M Plan.md\0" } });
    expect(await edited.branches.checkedDefaultBranch()).toBeNull();
    expect(edited.state.current.lastError).toContain("Plan.md");
    expect(edited.git.calls.map((call) => call.command)).not.toContain("rebase --abort");
  });

  test("keeps a rebase open when git cannot tell which files changed (#1511)", async () => {
    // An abort resets the files, so an edit since the crash would be lost.
    mkdirSync(join(vault, ".git", "rebase-merge"), { recursive: true });
    const { branches, git } = create({ "--no-optional-locks status": { exitCode: -1, stderr: "git took too long." } });
    const failure: unknown = await branches.checkedDefaultBranch().catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "git_failed" });
    expect(git.calls.map((call) => call.command)).not.toContain("rebase --abort");
  });

  test("reports an abort that fails", async () => {
    mkdirSync(join(vault, ".git", "rebase-apply"), { recursive: true });
    const { branches, state } = create({ "rebase --abort": { exitCode: 1, stderr: "fatal: locked" } });
    expect(await branches.checkedDefaultBranch()).toBeNull();
    expect(state.current.lastError).toContain("fatal: locked");
  });
});

test("with main and master on the remote and no origin/HEAD, Eva syncs main", async () => {
  // A second machine that took master would push the notes to another branch (#505).
  const { branches, git } = create({
    "symbolic-ref": { exitCode: 1 },
    "rev-parse --verify -q refs/remotes/origin/main": { stdout: "a\n" },
    "rev-parse --verify -q refs/remotes/origin/master": { stdout: "b\n" },
    "rev-parse --abbrev-ref": { stdout: "master\n" },
  });
  expect(await branches.mainBranch()).toBe("main");
  expect(git.calls.map((call) => call.command)).toContain("remote set-head origin --auto");
});

test("an unreadable count is an unpushed commit, but no unpushed merge", async () => {
  const { branches } = create({ "rev-list": { exitCode: 128 } });
  expect(await branches.hasUnpushedCommits("main")).toBe(true);
  expect(await branches.hasUnpushedMerge("main")).toBe(false);
});
