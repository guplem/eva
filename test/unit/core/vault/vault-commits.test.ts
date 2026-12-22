import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultCommits, type SecretFileGuard } from "../../../../src/core/vault/vault-commits.ts";
import { VaultGit } from "../../../../src/core/vault/vault-git.ts";
import { SyncState } from "../../../../src/core/vault/vault-sync-state.ts";
import { fakeGit, type FakeGit, type GitAnswer } from "../../../support/fake-git.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-commits-"));
  writeFileSync(join(vault, "Plan.md"), "A plan.");
  writeFileSync(join(vault, "Token.md"), `ghp_${"a1B2".repeat(9)}`);
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function create(
  answers: Readonly<Record<string, GitAnswer>>,
  secrets?: SecretFileGuard,
): { commits: VaultCommits; state: SyncState; git: FakeGit } {
  const git = fakeGit({ "diff --cached": { exitCode: 1 }, ...answers });
  const state = new SyncState();
  const vaultGit = new VaultGit({ vaultPath: vault, runner: git.runner, environment: {} });
  const commits = new VaultCommits({ vaultPath: vault, git: vaultGit, state, now: () => new Date(0), secrets });
  return { commits, state, git };
}

test("commits the other files when it withholds one, with the paths on stdin", async () => {
  const { commits, state, git } = create({});
  const entries = [
    { code: "??", path: "Plan.md" },
    { code: "??", path: "Token.md" },
  ];
  expect(await commits.commitChanges(entries)).toBe(true);
  expect(state.current).toMatchObject({
    lastCommitAt: new Date(0),
    withheldFiles: [{ path: "Token.md", reason: "secret" }],
  });
  const commit = git.calls.at(-1);
  expect(commit?.command).toBe(
    "commit -q --no-verify -m eva: autosave (1 file) --only --pathspec-from-file=- --pathspec-file-nul",
  );
  expect(commit?.options.stdin).toBe("Plan.md");
});

test("reports a step that git refuses, and commits nothing", async () => {
  const add = create({
    "add -A": { exitCode: 1, stderr: "fatal: no" },
    "--no-optional-locks": { stdout: "?? Plan.md\0" },
  });
  expect(await add.commits.commitChanges([{ code: "??", path: "Plan.md" }])).toBe(false);
  expect(add.state.current).toMatchObject({ status: "error", lastError: "git add failed: fatal: no" });
  const removal = create({ "update-index": { exitCode: 1, stderr: "fatal: no" } });
  expect(await removal.commits.commitChanges([{ code: " D", path: "Gone.md" }])).toBe(false);
  expect(removal.state.current.lastError).toBe("git update-index failed: fatal: no");
  const commit = create({ "commit ": { exitCode: 1, stderr: "fatal: no" } });
  expect(await commit.commits.commitChanges([{ code: "??", path: "Plan.md" }])).toBe(false);
  expect(commit.state.current.lastError).toBe("git commit failed: fatal: no");
});

test("encryptSecrets offers each changed and tracked file once, but no scratch file", async () => {
  const seen: string[] = [];
  const secrets: SecretFileGuard = {
    round: () => (path) => {
      seen.push(path);
      return null;
    },
    isPlainSecret: () => false,
  };
  const { commits } = create(
    {
      "ls-files": { stdout: "Plan.md\0Projects/coach/repos/clone-0/a.key\0" },
      "--no-optional-locks": { stdout: "?? Token.md\0 M Plan.md\0?? Folder/\0" },
    },
    secrets,
  );
  await commits.encryptSecrets();
  expect(seen).toEqual(["Token.md", "Plan.md"]);
});
