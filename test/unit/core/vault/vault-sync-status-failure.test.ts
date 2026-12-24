import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { EvaError } from "../../../../src/shared/errors.ts";
import type { Logger } from "../../../../src/shared/logger.ts";
import { type ProcessRunner, systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { createSync, other, remoteFiles, sandbox, useVaultSyncClones, vault } from "./vault-sync-support.ts";

/** A `git status` that fails must never look like a vault with no changes (#1511). */

useVaultSyncClones();

/** The real git, but `git status` takes too long while `fails` is true. */
function slowStatus(): { runner: ProcessRunner; fails: boolean } {
  const slow: { runner: ProcessRunner; fails: boolean } = {
    fails: true,
    runner: {
      run: (command, options) =>
        slow.fails && command.includes("status")
          ? Promise.reject(new EvaError("process_timeout", "git took longer than 20 seconds."))
          : systemProcessRunner.run(command, options),
    },
  };
  return slow;
}

const failed = { status: "error", lastError: "git status failed: git took longer than 20 seconds." };

describe("while git status fails", () => {
  test("a save is an error, and the next save that works sends the note", async () => {
    sandbox.write(vault, "New.md", "Text.\n");
    const slow = slowStatus();
    const sync = createSync(vault, { runner: slow.runner });
    expect(await sync.save()).toMatchObject(failed);
    expect(remoteFiles()).not.toContain("New.md");
    slow.fails = false;
    expect(await sync.save()).toMatchObject({ status: "ok", lastError: null });
    expect(remoteFiles()).toContain("New.md");
  });

  test("a pull is an error and counts as no fresh pull, and commitAll says that it failed", async () => {
    const sync = createSync(vault, { runner: slowStatus().runner });
    expect(await sync.pull()).toMatchObject(failed);
    expect(sync.freshPulls).toBe(0);
    expect(await sync.commitAll("Notes")).toBe(false);
  });

  test("a rebase that conflicts does not stay open", async () => {
    sandbox.write(other, "Note.md", "Theirs.\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "theirs");
    sandbox.git(other, "push", "-q", "origin", "HEAD:main");
    sandbox.write(vault, "Note.md", "Mine.\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "mine");
    const slow = slowStatus();
    slow.fails = false;
    const runner: ProcessRunner = {
      run: async (command, options) => {
        const result = await slow.runner.run(command, options);
        if (command.includes("rebase")) slow.fails = true;
        return result;
      },
    };
    expect((await createSync(vault, { runner }).pull()).status).toBe("error");
    expect(existsSync(join(vault, ".git", "rebase-merge"))).toBe(false);
  });

  test("edits that an older git keeps only in the stash still go back to the files", async () => {
    sandbox.write(other, "Other.md", "Theirs.\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "theirs");
    sandbox.git(other, "push", "-q", "origin", "HEAD:main");
    const slow = slowStatus();
    slow.fails = false;
    const commands: string[] = [];
    const runner: ProcessRunner = {
      run: async (command, options) => {
        commands.push(command.slice(1, 3).join(" "));
        if (command[2] === "apply") return { exitCode: 0, stdout: "", stderr: "" };
        const result = await slow.runner.run(command, options);
        if (command.includes("rebase")) slow.fails = true;
        return command[1] === "stash" && slow.fails ? { ...result, stdout: "stash@{0}: autostash\n" } : result;
      },
    };
    expect(await createSync(vault, { runner }).pull()).toMatchObject(failed);
    expect(commands).toContain("stash apply");
  });

  test("the list of conflicts raises no alert in a clean vault, and a pick changes nothing", async () => {
    const sync = createSync(vault, { runner: slowStatus().runner });
    expect(await sync.conflicts()).toMatchObject({ state: { status: "ok" }, conflicts: [] });
    expect(await sync.resolve("Note.md", "mine")).toMatchObject({ state: failed, conflicts: [], found: false });
  });

  test("a snapshot fails and says why in the log, so an undo never uses it", async () => {
    const reasons: unknown[] = [];
    const logger: Logger = { log: (_level, _message, details) => reasons.push(details?.["reason"]) };
    const sync = createSync(vault, { runner: slowStatus().runner, logger });
    expect(await sync.snapshot("refs/eva/test")).toBe(false);
    expect(reasons).toEqual([failed.lastError]);
  });
});
