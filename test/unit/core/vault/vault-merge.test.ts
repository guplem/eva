import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultGit } from "../../../../src/core/vault/vault-git.ts";
import { VaultMerge } from "../../../../src/core/vault/vault-merge.ts";
import { SyncState } from "../../../../src/core/vault/vault-sync-state.ts";
import { fakeGit, type FakeGit, type GitAnswer } from "../../../support/fake-git.ts";

const treeId = "1".repeat(40);
const mine = { mode: "100644", oid: "a".repeat(40) };
const theirs = { mode: "100644", oid: "b".repeat(40) };
const conflict = { path: "Plan.md", mine, theirs };
const mergeTree = {
  exitCode: 1,
  stdout: `${treeId}\0${mine.mode} ${mine.oid} 2\tPlan.md\0${theirs.mode} ${theirs.oid} 3\tPlan.md\0`,
};
let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-merge-"));
  mkdirSync(join(vault, ".git"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function create(answers: Readonly<Record<string, GitAnswer>>): { merge: VaultMerge; state: SyncState; git: FakeGit } {
  const git = fakeGit({ "merge-base": { exitCode: 1 }, ...answers });
  const state = new SyncState();
  const vaultGit = new VaultGit({ vaultPath: vault, runner: git.runner, environment: {} });
  return { merge: new VaultMerge({ vaultPath: vault, git: vaultGit, state, now: () => new Date(0) }), state, git };
}

test("reads stage 2 as this machine and stage 3 as the remote", async () => {
  const { merge } = create({ "merge-tree": mergeTree });
  expect(await merge.mergePlan("main")).toEqual({ tree: treeId, paths: [conflict] });
});

test("a pick holds only for the versions that the person saw", () => {
  const { merge } = create({});
  merge.setPick(conflict, "mine");
  merge.dropStalePicks({ tree: treeId, paths: [conflict] });
  expect(merge.pickOf("Plan.md")).toBe("mine");
  const newer = { tree: treeId, paths: [{ ...conflict, theirs: { ...theirs, oid: "c".repeat(40) } }] };
  merge.dropStalePicks(newer);
  expect(merge.pickOf("Plan.md")).toBeNull();
  expect(merge.needsPick(newer)).toBe(true);
});

test("a merge with no pick reports the conflict and writes nothing", async () => {
  const { merge, state, git } = create({ "merge-tree": mergeTree });
  expect(await merge.mergeRemote("main")).toBe(false);
  expect(state.current.status).toBe("conflict");
  expect(git.calls.map((call) => call.command.split(" ")[0])).toEqual(["merge-base", "merge-tree"]);
});

test("a merge with each pick commits both parents, moves forward and forgets the picks", async () => {
  const { merge, state, git } = create({
    "merge-tree": mergeTree,
    "write-tree": { stdout: "tree\n" },
    "commit-tree": { stdout: "commit\n" },
  });
  merge.setPick(conflict, "theirs");
  expect(await merge.mergeRemote("main")).toBe(true);
  expect(git.calls.map((call) => call.command).filter((command) => !command.startsWith("var "))).toEqual([
    "merge-base --is-ancestor origin/main HEAD",
    `merge-tree -z --write-tree --no-messages HEAD origin/main`,
    `read-tree ${treeId}`,
    `update-index --add --cacheinfo 100644 ${theirs.oid} Plan.md`,
    "write-tree",
    "commit-tree tree -p HEAD -p origin/main -m eva: resolve a conflict (1 file)",
    "merge --ff-only -q commit",
  ]);
  expect(state.current).toMatchObject({ status: "ok", lastCommitAt: new Date(0) });
  expect(merge.pickOf("Plan.md")).toBeNull();
});

test("a refused step reports its reason and keeps the picks", async () => {
  const { merge, state } = create({ "merge-tree": mergeTree, "read-tree": { exitCode: 1, stderr: "fatal: no" } });
  merge.setPick(conflict, "mine");
  expect(await merge.mergeRemote("main")).toBe(false);
  expect(state.current.lastError).toBe("git read-tree failed: fatal: no");
  expect(merge.pickOf("Plan.md")).toBe("mine");
});
