import { expect, test } from "bun:test";
import { VaultBranches } from "../../../../src/core/vault/vault-branches.ts";
import { CommitSecrets } from "../../../../src/core/vault/vault-commit-secrets.ts";
import { VaultCommits } from "../../../../src/core/vault/vault-commits.ts";
import { VaultGit } from "../../../../src/core/vault/vault-git.ts";
import { VaultMerge } from "../../../../src/core/vault/vault-merge.ts";
import { VaultRemote } from "../../../../src/core/vault/vault-remote.ts";
import { SyncState } from "../../../../src/core/vault/vault-sync-state.ts";
import { fakeGit, type GitAnswer } from "../../../support/fake-git.ts";

function create(answers: Readonly<Record<string, GitAnswer>>): {
  remote: VaultRemote;
  state: SyncState;
  commands: () => string[];
} {
  const git = fakeGit({ "rev-list --merges": { stdout: "0" }, "rev-list --count": { stdout: "1" }, ...answers });
  const state = new SyncState();
  const vaultGit = new VaultGit({ vaultPath: "/no-vault", runner: git.runner, environment: {} });
  const shared = { vaultPath: "/no-vault", git: vaultGit, state, now: () => new Date(0) };
  const parts = { ...shared, branches: new VaultBranches(shared), commits: new VaultCommits(shared) };
  const remote = new VaultRemote({ ...parts, merge: new VaultMerge(shared), commitSecrets: new CommitSecrets(parts) });
  return { remote, state, commands: () => git.calls.map((call) => call.command) };
}

test("pushes after a fetch and a rebase", async () => {
  const { remote, state, commands } = create({});
  await remote.pushWithRetry("main");
  expect(state.current).toMatchObject({ status: "ok", lastPushAt: new Date(0) });
  expect(commands().filter((command) => /^(fetch|rebase|push)/.test(command))).toEqual([
    "fetch -q origin main",
    "rebase -q --autostash origin/main",
    "push -q origin HEAD:main",
  ]);
});

test("tries a refused push 3 times, then names the reason", async () => {
  const { remote, state, commands } = create({ push: { exitCode: 1, stderr: "rejected" } });
  await remote.pushWithRetry("main");
  expect(commands().filter((command) => command.startsWith("push"))).toHaveLength(3);
  expect(state.current).toMatchObject({ status: "error", lastError: "The push failed 3 times: rejected" });
});

test("a fetch that fails is offline, and pushes nothing", async () => {
  const { remote, state, commands } = create({ fetch: { exitCode: 128, stderr: "no network" } });
  await remote.pushWithRetry("main");
  expect(state.current.status).toBe("offline");
  expect(commands()).toEqual(["fetch -q origin main"]);
});

test("aborts a rebase that fails with no conflicted file, and reports an error, not a conflict", async () => {
  const { remote, state, commands } = create({ "rebase -q": { exitCode: 1, stderr: "timeout" } });
  expect(await remote.rebaseOnto("main")).toBe(false);
  expect(commands()).toContain("rebase --abort");
  expect(state.current).toMatchObject({ status: "error", lastError: "The rebase on the remote failed: timeout" });
});
