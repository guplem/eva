import { expect, test } from "bun:test";
import { VaultBranches } from "../../../../src/core/vault/vault-branches.ts";
import { CommitSecrets } from "../../../../src/core/vault/vault-commit-secrets.ts";
import { VaultCommits } from "../../../../src/core/vault/vault-commits.ts";
import { VaultConflicts } from "../../../../src/core/vault/vault-conflicts.ts";
import { VaultGit } from "../../../../src/core/vault/vault-git.ts";
import { VaultMerge } from "../../../../src/core/vault/vault-merge.ts";
import { VaultRemote } from "../../../../src/core/vault/vault-remote.ts";
import { SyncState } from "../../../../src/core/vault/vault-sync-state.ts";
import { fakeGit, type FakeGit, type GitAnswer } from "../../../support/fake-git.ts";

const mine = "a".repeat(40);
const theirs = "b".repeat(40);

function create(answers: Readonly<Record<string, GitAnswer>>): { conflicts: VaultConflicts; git: FakeGit } {
  const git = fakeGit({
    "symbolic-ref": { stdout: "origin/main\n" },
    "rev-parse --abbrev-ref": { stdout: "main\n" },
    [`cat-file blob ${mine}`]: { stdout: "Mine.\n" },
    [`cat-file blob ${theirs}`]: { stdout: "Theirs.\n" },
    "cat-file -s": { stdout: "7\n" },
    ...answers,
  });
  const state = new SyncState();
  const vaultGit = new VaultGit({ vaultPath: "/no-vault", runner: git.runner, environment: {} });
  const shared = { vaultPath: "/no-vault", git: vaultGit, state, now: () => new Date(0) };
  const parts = {
    ...shared,
    branches: new VaultBranches(shared),
    commits: new VaultCommits(shared),
    merge: new VaultMerge(shared),
  };
  const remote = new VaultRemote({ ...parts, commitSecrets: new CommitSecrets(parts) });
  return { conflicts: new VaultConflicts({ ...parts, remote }), git };
}

const stages = (path: string): string => [`100644 ${theirs} 2\t${path}`, `100644 ${mine} 3\t${path}`, ""].join("\0");

test("in an uncommitted conflict, stage 3 is this machine's edit", async () => {
  const { conflicts } = create({
    "--no-optional-locks": { stdout: "UU Plan.md\0" },
    "ls-files": { stdout: stages("Plan.md") },
  });
  expect((await conflicts.report()).conflicts).toEqual([
    { path: "Plan.md", kind: "uncommitted", picked: null, mine: "Mine.\n", theirs: "Theirs.\n" },
  ]);
});

test("in a committed conflict, a pick waits until every note has one", async () => {
  const { conflicts, git } = create({
    "merge-tree": { exitCode: 1, stdout: `tree\0${stages("Plan.md")}${stages("Trip.md")}` },
  });
  expect(await conflicts.resolve("Plan.md", "theirs")).toMatchObject({
    found: true,
    conflicts: [
      { path: "Plan.md", kind: "committed", picked: "theirs" },
      { path: "Trip.md", kind: "committed", picked: null },
    ],
  });
  expect(git.calls.some((call) => /^(write-tree|push)/.test(call.command))).toBe(false);
});

test("a long version shows no text, and a note with no conflict is not found", async () => {
  const { conflicts } = create({
    "cat-file -s": { stdout: "200001\n" },
    "merge-tree": { exitCode: 1, stdout: `tree\0${stages("Plan.md")}` },
  });
  expect((await conflicts.report()).conflicts).toMatchObject([{ mine: null, theirs: null }]);
  expect(await conflicts.resolve("Other.md", "mine")).toMatchObject({ found: false });
});
