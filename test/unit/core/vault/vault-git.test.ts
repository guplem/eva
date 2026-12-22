import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firstLine, localTimeoutMs, unmergedPaths, VaultGit } from "../../../../src/core/vault/vault-git.ts";
import { EvaError } from "../../../../src/shared/errors.ts";
import { fakeGit } from "../../../support/fake-git.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-vault-git-"));
  mkdirSync(join(vault, ".git"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("VaultGit.run", () => {
  test("runs git in the vault with literal paths, no prompt and the given timeout", async () => {
    const git = fakeGit();
    await new VaultGit({ vaultPath: vault, runner: git.runner, environment: { HOME: "/home" } }).run(
      ["add", "-A"],
      localTimeoutMs,
      { GIT_INDEX_FILE: "index" },
      "a\0b",
    );
    expect(git.calls).toEqual([
      {
        command: "add -A",
        options: {
          cwd: vault,
          stdin: "a\0b",
          timeoutMs: localTimeoutMs,
          environment: { HOME: "/home", GIT_INDEX_FILE: "index", GIT_TERMINAL_PROMPT: "0", GIT_LITERAL_PATHSPECS: "1" },
        },
      },
    ]);
  });

  test("a command that writes a commit uses Eva's name only while git finds no identity", async () => {
    const answers: Record<string, { exitCode: number }> = { "var GIT_COMMITTER_IDENT": { exitCode: 128 } };
    const git = fakeGit(answers);
    const vaultGit = new VaultGit({ vaultPath: vault, runner: git.runner, environment: {} });
    await vaultGit.run(["commit"], localTimeoutMs);
    answers["var GIT_COMMITTER_IDENT"] = { exitCode: 0 };
    await vaultGit.run(["commit"], localTimeoutMs);
    await vaultGit.run(["commit"], localTimeoutMs);
    // A found identity is kept, so the third commit does not ask again.
    expect(git.calls.map((call) => [call.command, call.options.environment["GIT_AUTHOR_NAME"]])).toEqual([
      ["var GIT_COMMITTER_IDENT", undefined],
      ["commit", "Eva"],
      ["var GIT_COMMITTER_IDENT", undefined],
      ["commit", undefined],
      ["commit", undefined],
    ]);
  });

  test("a git that cannot start is a failed result, never an exception", async () => {
    const runner = { run: () => Promise.reject(new EvaError("process_timeout", "git took too long.")) };
    const vaultGit = new VaultGit({ vaultPath: vault, runner, environment: {} });
    expect(await vaultGit.run(["commit"], localTimeoutMs)).toEqual({
      exitCode: -1,
      stdout: "",
      stderr: "git took too long.",
    });
  });
});

test("statusEntries reads the old path of a rename as an entry of its own", async () => {
  const git = fakeGit({ "--no-optional-locks status": { stdout: "R  New.md\0Old.md\0UU Plan.md\0?? a b.md\0" } });
  const entries = await new VaultGit({ vaultPath: vault, runner: git.runner, environment: {} }).statusEntries();
  expect(entries).toEqual([
    { code: "R ", path: "New.md" },
    { code: "R ", path: "Old.md", isStagedSource: true },
    { code: "UU", path: "Plan.md" },
    { code: "??", path: "a b.md" },
  ]);
  expect(unmergedPaths(entries)).toEqual(["Plan.md"]);
});

test("removes an index.lock only when it is old", () => {
  const vaultGit = new VaultGit({ vaultPath: vault, runner: fakeGit().runner, environment: {} });
  const lock = join(vault, ".git", "index.lock");
  writeFileSync(lock, "");
  vaultGit.removeStaleIndexLock();
  expect(existsSync(lock)).toBe(true);
  const old = new Date(Date.now() - 31 * 60_000);
  utimesSync(lock, old, old);
  vaultGit.removeStaleIndexLock();
  expect(existsSync(lock)).toBe(false);
});

test("firstLine skips the empty lines, and is never empty", () => {
  expect(firstLine({ exitCode: 1, stdout: "", stderr: "\n  fatal: no\nmore" })).toBe("fatal: no");
  expect(firstLine({ exitCode: 1, stdout: "", stderr: "" })).toContain("exit code 1");
});
