import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { VaultGit } from "../../../../src/core/vault/vault-git.ts";
import { VaultSnapshotStore } from "../../../../src/core/vault/vault-snapshot-store.ts";
import { turnSnapshotRef } from "../../../../src/core/vault/vault-snapshots.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { createGitSandbox, gitEnvironment, gitHookTimeoutMs, type GitSandbox } from "../../../support/git-sandbox.ts";
import { fakeGit } from "../../../support/fake-git.ts";

const answer = { before: turnSnapshotRef("chat", 0, "before"), after: turnSnapshotRef("chat", 0, "after") };
let sandbox: GitSandbox;
let vault: string;
let store: VaultSnapshotStore;

beforeEach(() => {
  sandbox = createGitSandbox();
  vault = sandbox.clone("vault");
  const git = new VaultGit({ vaultPath: vault, runner: systemProcessRunner, environment: gitEnvironment });
  store = new VaultSnapshotStore({ vaultPath: vault, git });
}, gitHookTimeoutMs);
afterEach(() => {
  sandbox.dispose();
}, gitHookTimeoutMs);

test("undoes the edit and the new file of an answer, and leaves the index alone", async () => {
  sandbox.write(vault, "Plan.md", "The plan.\n");
  expect(await store.snapshot(answer.before)).toBe(true);
  sandbox.write(vault, "Plan.md", "Another plan.\n");
  sandbox.write(vault, "New folder/New.md", "New.\n");
  expect(await store.snapshot(answer.after)).toBe(true);
  expect(await store.changedFiles(answer.before, answer.after)).toEqual(["New folder/New.md", "Plan.md"]);
  await store.undo([answer]);
  expect(readFileSync(join(vault, "Plan.md"), "utf-8")).toBe("The plan.\n");
  expect(existsSync(join(vault, "New folder"))).toBe(false);
  expect(sandbox.git(vault, "diff", "--cached", "--name-only")).toBe("");
});

test("deletes the snapshots of a chat, but not the ones to keep", async () => {
  await store.snapshot(answer.before);
  await store.snapshot(answer.after);
  await store.deleteSnapshots("chat", new Set([answer.after]));
  expect(await store.changedFiles(answer.before, answer.after)).toBeNull();
  expect(sandbox.git(vault, "for-each-ref", "--format=%(refname)", answer.after)).toBe(answer.after);
});

test("a snapshot that git refuses is false, with one warning", async () => {
  const warnings: string[] = [];
  const failing = new VaultGit({
    vaultPath: vault,
    runner: fakeGit({ "write-tree": { exitCode: 1, stderr: "fatal: no" } }).runner,
    environment: {},
  });
  const logger = {
    log: (_level: string, message: string) => {
      warnings.push(message);
    },
  };
  expect(await new VaultSnapshotStore({ vaultPath: vault, git: failing, logger }).snapshot(answer.before)).toBe(false);
  expect(warnings).toEqual(["Eva could not save a snapshot of the vault."]);
});
