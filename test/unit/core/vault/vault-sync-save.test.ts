import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitEnvironmentWithToken } from "../../../../src/core/instance/child-environments.ts";
import { VaultSync } from "../../../../src/core/vault/vault-sync.ts";
import type { Logger } from "../../../../src/shared/logger.ts";
import { type ProcessRunner, systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import { createSync, remoteFiles, sandbox, vault, other, useVaultSyncClones } from "./vault-sync-support.ts";

useVaultSyncClones();

describe("VaultSync.save", () => {
  test("commits every change and pushes it", async () => {
    sandbox.write(vault, "Life/Diary/2026-10-14.md", "A first.\n");
    sandbox.write(vault, "Methods/New.md", "Steps.\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(remoteFiles()).toContain("Life/Diary/2026-10-14.md");
    expect(sandbox.git(vault, "log", "-1", "--format=%s")).toBe("eva: autosave (2 files)");
  });

  test("a new machine with no git name or email still saves, as Eva", async () => {
    sandbox.git(vault, "config", "--unset", "user.name");
    sandbox.git(vault, "config", "--unset", "user.email");
    // git would guess an email from the machine's name; a new server often has no such name.
    sandbox.git(vault, "config", "user.useConfigOnly", "true");
    sandbox.write(sandbox.root, "empty.gitconfig", "");
    // No name or email anywhere: not in the variables, nor in the person's own git settings.
    const noIdentity = {
      ...Object.fromEntries(Object.entries(gitEnvironment).filter(([name]) => !/^GIT_(AUTHOR|COMMITTER)_/.test(name))),
      GIT_CONFIG_GLOBAL: join(sandbox.root, "empty.gitconfig"),
      GIT_CONFIG_NOSYSTEM: "1",
    };
    sandbox.write(vault, "Methods/New.md", "Steps.\n");
    const sync = createSync(vault, { environment: noIdentity });
    const state = await sync.save();
    expect(state.status).toBe("ok");
    expect(sandbox.git(vault, "log", "-1", "--format=%an <%ae>")).toBe("Eva <eva@localhost>");

    // A name that the person sets later, while Eva runs, wins from the next save on.
    sandbox.git(vault, "config", "user.name", "Alex");
    sandbox.git(vault, "config", "user.email", "alex@example.invalid");
    sandbox.write(vault, "Methods/Later.md", "More steps.\n");
    await sync.save();
    expect(sandbox.git(vault, "log", "-1", "--format=%an <%ae>")).toBe("Alex <alex@example.invalid>");
  });

  test("the person's own git name and email stay on the commits", async () => {
    sandbox.write(vault, "Methods/New.md", "Steps.\n");
    await createSync(vault).save();
    expect(sandbox.git(vault, "log", "-1", "--format=%an")).toBe("Eva Test");
  });

  test("the instance's commit identity signs the autosave, over the vault's own git settings", async () => {
    sandbox.git(vault, "config", "user.name", "Someone Else");
    sandbox.git(vault, "config", "user.email", "someone@example.invalid");
    const environment = gitEnvironmentWithToken(
      gitEnvironment,
      {},
      { name: "Example User", email: "1234+example-user@users.noreply.github.com" },
    );
    sandbox.write(vault, "Methods/New.md", "Steps.\n");
    expect((await createSync(vault, { environment }).save()).status).toBe("ok");
    expect(sandbox.git(vault, "log", "-1", "--format=%an <%ae> %cn <%ce>")).toBe(
      "Example User <1234+example-user@users.noreply.github.com> Example User <1234+example-user@users.noreply.github.com>",
    );
  });

  test("saves a folder that an agent renamed with git mv, so the rename is staged already", async () => {
    sandbox.write(vault, "Projects/2026-10-21-1924-jobseaker/AGENTS.md", "A project.\n");
    expect((await createSync(vault).save()).status).toBe("ok");
    sandbox.git(vault, "mv", "Projects/2026-10-21-1924-jobseaker", "Projects/2026-10-21-1924-jobseeker");
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(remoteFiles()).toContain("Projects/2026-10-21-1924-jobseeker/AGENTS.md");
    expect(remoteFiles()).not.toContain("jobseaker");
  });

  test("saves a note that an agent deleted with git rm, so the deletion is staged already (#631)", async () => {
    sandbox.write(vault, "Notes/Next Steps.md", "Steps.\n");
    sandbox.write(vault, "Notes/Keep.md", "Kept.\n");
    expect((await createSync(vault).save()).status).toBe("ok");
    sandbox.git(vault, "rm", "-q", "Notes/Next Steps.md");
    sandbox.write(vault, "Notes/Keep.md", "Kept, with an edit.\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(remoteFiles()).not.toContain("Next Steps.md");
    expect(sandbox.git(sandbox.remote, "show", "main:Notes/Keep.md")).toBe("Kept, with an edit.");
  });

  test("keeps a note on the remote that git rm --cached took out of the index only (#631)", async () => {
    sandbox.write(vault, "Notes/Kept.md", "Kept.\n");
    expect((await createSync(vault).save()).status).toBe("ok");
    sandbox.git(vault, "rm", "-q", "--cached", "Notes/Kept.md");
    const after = await createSync(vault).save();
    expect(after.lastError).toBeNull();
    expect(after.status).toBe("ok");
    expect(remoteFiles()).toContain("Notes/Kept.md");
  });

  test("saves the other notes when a new note vanishes between the status read and the add (#631)", async () => {
    sandbox.write(vault, "Notes/Draft.md", "Gone soon.\n");
    sandbox.write(vault, "Notes/Stays.md", "Stays.\n");
    // A person or an agent can rename a note while Eva saves; the status read then names a path that is gone.
    const racing: ProcessRunner = {
      run(command, options) {
        if (command[1] === "add") rmSync(join(vault, "Notes/Draft.md"), { force: true });
        return systemProcessRunner.run(command, options);
      },
    };
    const state = await createSync(vault, { runner: racing }).save();
    expect(state.status).toBe("ok");
    expect(remoteFiles()).toContain("Notes/Stays.md");
    expect(remoteFiles()).not.toContain("Notes/Draft.md");
  });

  test("a failing pre-commit hook in the vault never blocks an autosave (lesson 27)", async () => {
    sandbox.write(vault, ".git/hooks/pre-commit", "#!/bin/sh\nexit 1\n");
    chmodSync(join(vault, ".git", "hooks", "pre-commit"), 0o755);
    sandbox.write(vault, "Methods/New.md", "Steps.\n");
    expect((await createSync(vault).save()).status).toBe("ok");
    expect(remoteFiles()).toContain("Methods/New.md");
  });

  test("does nothing and stays quiet when nothing changed", async () => {
    const sync = createSync(vault);
    const state = await sync.save();
    expect(state.status).toBe("ok");
    expect(state.lastCommitAt).toBeNull();
    expect(sandbox.git(vault, "rev-list", "--count", "HEAD")).toBe("1");
  });

  test("rebases on a remote that moved on, then pushes", async () => {
    sandbox.write(other, "other.md", "from another machine\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "other");
    sandbox.git(other, "push", "-q", "origin", "main");

    sandbox.write(vault, "mine.md", "from this machine\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(remoteFiles().split("\n").sort()).toEqual(["AGENTS.md", "mine.md", "other.md"]);
  });

  test("keeps a file with a secret out of the commit and reports it, but saves the rest", async () => {
    sandbox.write(vault, "Toolbox/keys.md", "token ghp_" + "a".repeat(36) + "\n");
    sandbox.write(vault, "Methods/Safe.md", "safe\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(state.withheldFiles).toEqual([{ path: "Toolbox/keys.md", reason: "secret" }]);
    expect(remoteFiles()).toContain("Methods/Safe.md");
    expect(remoteFiles()).not.toContain("Toolbox/keys.md");
    expect(existsSync(join(vault, "Toolbox/keys.md"))).toBe(true);
  });

  test("commits a binary file whose bytes happen to match a loose token shape", async () => {
    mkdirSync(join(vault, "Life"), { recursive: true });
    const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0x00]), Buffer.from("123456789:" + "c".repeat(35))]);
    writeFileSync(join(vault, "Life/Photo.jpg"), photo);
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(state.withheldFiles).toEqual([]);
    expect(remoteFiles()).toContain("Life/Photo.jpg");
  });

  test("a project folder keeps no plain secret any more: its secrets reach the vault only encrypted (#707)", async () => {
    sandbox.write(vault, "Projects/2025-01-01-1200-app/.env", "TOKEN=ghp_" + "b".repeat(36) + "\n");
    const state = await createSync(vault).save();
    expect(state.withheldFiles).toEqual([{ path: "Projects/2025-01-01-1200-app/.env", reason: "secret" }]);
    expect(remoteFiles()).not.toContain("Projects/2025-01-01-1200-app/.env");
  });

  test("reports a conflict, keeps the local commit, and never discards a change", async () => {
    sandbox.write(other, "AGENTS.md", "# Theirs\n");
    sandbox.git(other, "commit", "-q", "-am", "theirs");
    sandbox.git(other, "push", "-q", "origin", "main");

    sandbox.write(vault, "AGENTS.md", "# Mine\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("conflict");
    expect(readFileSync(join(vault, "AGENTS.md"), "utf-8")).toBe("# Mine\n");
    expect(sandbox.git(vault, "log", "-1", "--format=%s")).toBe("eva: autosave (1 file)");
    expect(existsSync(join(vault, ".git", "rebase-merge"))).toBe(false);
  });

  test("reports offline when the remote cannot be reached, with the notes committed", async () => {
    sandbox.git(vault, "remote", "set-url", "origin", join(sandbox.root, "missing.git"));
    sandbox.write(vault, "note.md", "kept\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("offline");
    expect(state.lastError).toContain("The notes are committed here, but Eva could not reach the remote:");
    expect(state.lastError).toContain("missing.git");
    expect(sandbox.git(vault, "status", "--porcelain")).toBe("");
  });

  test("the redact option hides a secret that git names in its error (#447)", async () => {
    sandbox.git(vault, "remote", "set-url", "origin", join(sandbox.root, "token-value", "missing.git"));
    const sync = new VaultSync({
      vaultPath: vault,
      runner: systemProcessRunner,
      environment: gitEnvironment,
      now: () => new Date(2026, 9, 14, 12, 0),
      redact: (text) => text.replaceAll("token-value", "[redacted]"),
    });
    const pulled = await sync.pull();
    expect(pulled.lastError).toContain("[redacted]");
    expect(pulled.lastError).not.toContain("token-value");
    sandbox.git(vault, "remote", "set-url", "origin", sandbox.remote);
    expect((await sync.pull()).lastError).toBeNull();
  });

  test("a fetch or a push that fails with no error output still gives a reason (#430)", async () => {
    const silentOn =
      (step: string): ProcessRunner["run"] =>
      (command, options) =>
        command[1] === step
          ? Promise.resolve({ exitCode: 128, stdout: "", stderr: "" })
          : systemProcessRunner.run(command, options);
    const pulled = await createSync(vault, { runner: { run: silentOn("fetch") } }).pull();
    expect(pulled.status).toBe("offline");
    expect(pulled.lastError).toContain("git ended with exit code 128 and wrote no error.");
    sandbox.write(vault, "note.md", "kept\n");
    const committed = await createSync(vault, { runner: { run: silentOn("commit") } }).save();
    expect(committed.lastError).toBe("git commit failed: git ended with exit code 128 and wrote no error.");
    const saved = await createSync(vault, { runner: { run: silentOn("push") } }).save();
    expect(saved.lastError).toContain("git ended with exit code 128 and wrote no error.");
  });

  test("stays out of a branch that is not the default branch", async () => {
    sandbox.git(vault, "switch", "-q", "-c", "feat/work");
    sandbox.write(vault, "note.md", "kept\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("skipped");
    expect(sandbox.git(vault, "status", "--porcelain")).toContain("note.md");
  });

  test("passes the paths on stdin, so many files never exceed the Windows command line (#505)", async () => {
    const commands: { command: readonly string[]; stdin: string | undefined }[] = [];
    const recording: ProcessRunner = {
      run(command, options) {
        commands.push({ command, stdin: options.stdin });
        return systemProcessRunner.run(command, options);
      },
    };
    // A held-back secret makes the commit name its files with --only.
    sandbox.write(vault, "Toolbox/keys.md", "token ghp_" + "c".repeat(36) + "\n");
    for (let index = 0; index < 40; index += 1) sandbox.write(vault, `Notes/n ${String(index)}.md`, "x\n");
    const state = await createSync(vault, { runner: recording }).save();
    expect(state.status).toBe("ok");
    expect(remoteFiles()).toContain("Notes/n 39.md");
    expect(remoteFiles()).not.toContain("Toolbox/keys.md");
    for (const step of ["add", "commit"]) {
      const run = commands.find(({ command }) => command[1] === step);
      expect(run?.command.some((part) => part.includes("Notes/"))).toBe(false);
      expect(run?.stdin?.split("\0")).toContain("Notes/n 39.md");
    }
    // A status that a timeout kills must leave no index.lock (lesson 81).
    const status = commands.find(({ command }) => command.includes("status"));
    expect(status?.command.slice(1, 3)).toEqual(["--no-optional-locks", "status"]);
  });

  test("a name with accents and spaces reaches the remote through the paths on stdin (#505)", async () => {
    // A held-back secret makes the commit name its files with --only.
    sandbox.write(vault, "Toolbox/keys.md", "token ghp_" + "d".repeat(36) + "\n");
    sandbox.write(vault, "Notes/Café del mar ñ.md", "x\n");
    expect((await createSync(vault).save()).status).toBe("ok");
    expect(sandbox.git(sandbox.remote, "-c", "core.quotePath=false", "ls-tree", "-r", "--name-only", "main")).toContain(
      "Notes/Café del mar ñ.md",
    );
  });

  // Windows forbids "*" in a file name.
  test.skipIf(process.platform === "win32")(
    "a path on stdin matches literally: n*.md never pulls in a held-back nb.md (#505)",
    async () => {
      sandbox.write(vault, "Notes/n*.md", "x\n");
      sandbox.write(vault, "Notes/nb.md", "token ghp_" + "e".repeat(36) + "\n");
      const state = await createSync(vault).save();
      expect(state.status).toBe("ok");
      expect(state.withheldFiles).toEqual([{ path: "Notes/nb.md", reason: "secret" }]);
      expect(remoteFiles()).toContain("Notes/n*.md");
      expect(remoteFiles()).not.toContain("Notes/nb.md");
    },
  );

  test("keeps an index.lock just under 30 minutes old, and removes one just over, with a warning (#505)", async () => {
    const lock = join(vault, ".git", "index.lock");
    const logged: { level: string; message: string }[] = [];
    const logger: Logger = { log: (level, message) => logged.push({ level, message }) };
    sandbox.write(vault, "note.md", "kept\n");
    writeFileSync(lock, "");
    // A person's git commit holds the lock while its editor is open.
    const underLimit = new Date(Date.now() - 29 * 60_000);
    utimesSync(lock, underLimit, underLimit);
    expect((await createSync(vault, { logger }).save()).status).toBe("error");
    expect(existsSync(lock)).toBe(true);
    expect(logged.some(({ message }) => message.includes("index.lock"))).toBe(false);
    const overLimit = new Date(Date.now() - 31 * 60_000);
    utimesSync(lock, overLimit, overLimit);
    expect((await createSync(vault, { logger }).save()).status).toBe("ok");
    expect(existsSync(lock)).toBe(false);
    expect(remoteFiles()).toContain("note.md");
    expect(logged).toContainEqual({ level: "warn", message: "Eva removed a stale index.lock from the vault." });
  });

  test("syncs a vault on master with no origin/HEAD, when the remote has only master (#505)", async () => {
    sandbox.git(vault, "switch", "-q", "-c", "master");
    sandbox.git(vault, "push", "-q", "-u", "origin", "master");
    // The remote has only master, as after git init and a first push -u.
    sandbox.git(sandbox.remote, "symbolic-ref", "HEAD", "refs/heads/master");
    sandbox.git(vault, "push", "-q", "origin", "--delete", "main");
    sandbox.git(vault, "remote", "set-head", "origin", "-d");
    sandbox.write(vault, "note.md", "kept\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(sandbox.git(sandbox.remote, "ls-tree", "-r", "--name-only", "master")).toContain("note.md");
  });

  test("with no origin/HEAD, asks the remote for its default: master, even when main exists too (#505)", async () => {
    sandbox.git(vault, "switch", "-q", "-c", "master");
    sandbox.git(vault, "push", "-q", "-u", "origin", "master");
    sandbox.git(sandbox.remote, "symbolic-ref", "HEAD", "refs/heads/master");
    sandbox.git(vault, "remote", "set-head", "origin", "-d");
    sandbox.write(vault, "note.md", "kept\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(sandbox.git(sandbox.remote, "ls-tree", "-r", "--name-only", "master")).toContain("note.md");
    expect(remoteFiles()).not.toContain("note.md");
  });

  test("offline with no origin/HEAD, never takes a branch's upstream as the default (#505)", async () => {
    sandbox.git(vault, "switch", "-q", "-c", "trunk");
    sandbox.git(vault, "push", "-q", "-u", "origin", "trunk");
    sandbox.git(sandbox.remote, "symbolic-ref", "HEAD", "refs/heads/trunk");
    sandbox.git(vault, "push", "-q", "origin", "--delete", "main");
    sandbox.git(vault, "remote", "set-head", "origin", "-d");
    sandbox.git(vault, "remote", "set-url", "origin", join(sandbox.root, "missing.git"));
    sandbox.write(vault, "note.md", "kept\n");
    expect((await createSync(vault).save()).status).toBe("skipped");
  });

  test("with no origin/HEAD and an unreachable remote, falls back to the remote's main (#505)", async () => {
    sandbox.git(vault, "remote", "set-head", "origin", "-d");
    sandbox.git(vault, "remote", "set-url", "origin", join(sandbox.root, "missing.git"));
    sandbox.write(vault, "note.md", "kept\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("offline");
    expect(sandbox.git(vault, "log", "-1", "--format=%s")).toBe("eva: autosave (1 file)");
  });

  test("with no origin/HEAD, stays out of a second branch that has an upstream, while the remote has main (#505)", async () => {
    sandbox.git(vault, "remote", "set-head", "origin", "-d");
    sandbox.git(vault, "switch", "-q", "-c", "ideas");
    sandbox.git(vault, "push", "-q", "-u", "origin", "ideas");
    sandbox.write(vault, "note.md", "kept\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("skipped");
    expect(state.lastError).toBe(
      "Eva syncs main, but the vault is on ideas. If main is right, ask the Assistant to switch the vault back to it.",
    );
    expect(sandbox.git(sandbox.remote, "ls-tree", "-r", "--name-only", "ideas")).not.toContain("note.md");
  });

  test("pauses each step while the vault is on the branch of a vault upgrade (#773)", async () => {
    sandbox.git(vault, "switch", "-q", "-c", "upgrade-v3");
    sandbox.write(vault, "note.md", "kept\n");
    const sync = createSync(vault);
    for (const state of [await sync.save(), await sync.pull()]) {
      expect(state.status).toBe("paused");
      expect(state.lastError).toBe("Paused for the vault upgrade. Ask the Assistant to finish or drop it.");
    }
    expect(sandbox.git(vault, "status", "--porcelain")).toContain("note.md");
  });

  test("commitAll commits on any branch with its own message, and pushes nothing (#773)", async () => {
    sandbox.git(vault, "switch", "-q", "-c", "upgrade-v3");
    sandbox.write(vault, "note.md", "kept\n");
    const sync = createSync(vault);
    expect(await sync.commitAll("Notes written during the upgrade")).toBe(true);
    expect(sandbox.git(vault, "log", "-1", "--format=%s")).toBe("Notes written during the upgrade");
    expect(sandbox.git(sandbox.remote, "branch", "--list", "upgrade-v3")).toBe("");
    expect(await sync.mainBranch()).toBe("main");
  });

  test("a vault with no remote on master commits and reports no branch mismatch (#505)", async () => {
    sandbox.git(vault, "remote", "remove", "origin");
    sandbox.git(vault, "switch", "-q", "-c", "master");
    sandbox.write(vault, "note.md", "kept\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("offline");
    expect(sandbox.git(vault, "log", "-1", "--format=%s")).toBe("eva: autosave (1 file)");
  });

  test("a vault with no remote stays out of a branch that is neither main nor master (#505)", async () => {
    sandbox.git(vault, "remote", "remove", "origin");
    sandbox.git(vault, "switch", "-q", "-c", "ideas");
    sandbox.write(vault, "note.md", "kept\n");
    expect((await createSync(vault).save()).status).toBe("skipped");
  });

  test("never commits a file of a project's `repos/` folder, even when the vault's .gitignore does not list it (#774)", async () => {
    sandbox.write(vault, "Projects/2025-01-01-1200-app/repos/AGENTS.md", "Eva's line for a clone chat.\n");
    sandbox.write(vault, "Projects/2025-01-01-1200-app/repos/clone-0/.mentions/Plan.md", "A copy.\n");
    sandbox.write(vault, "Projects/2025-01-01-1200-app/plan.md", "The plan.\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(remoteFiles()).toContain("Projects/2025-01-01-1200-app/plan.md");
    expect(remoteFiles()).not.toContain("repos/");
  });

  test("never commits or snapshots a specialist's copy of a mentioned file, which a crash can leave behind (#753)", async () => {
    sandbox.write(vault, "Projects/2025-01-01-1200-coach/.mentions/s1/Plan-0123456789ab.md", "A copy.\n");
    sandbox.write(vault, "Projects/2025-01-01-1200-coach/log.md", "Ran 5 km.\n");
    const sync = createSync(vault);
    await sync.snapshot("refs/eva/turns/s1/0/after");
    expect(sandbox.git(vault, "ls-tree", "-r", "--name-only", "refs/eva/turns/s1/0/after")).not.toContain(".mentions");
    const state = await sync.save();
    expect(state.status).toBe("ok");
    expect(remoteFiles()).toContain("Projects/2025-01-01-1200-coach/log.md");
    expect(remoteFiles()).not.toContain(".mentions");
  });

  test("never commits or snapshots an empty placeholder that the shell sandbox puts in a project folder (#759)", async () => {
    // While a command of a project folder's chat runs, the sandbox puts these there, and a stopped
    // pi command leaves them.
    for (const name of [".bashrc", ".mcp.json", ".pi", ".gitconfig"])
      sandbox.write(vault, `Projects/2025-01-01-1200-coach/${name}`, "");
    // A name with content is the person's own, and so is an empty file anywhere else.
    sandbox.write(vault, "Projects/2025-01-01-1200-coach/.profile", "export A=1\n");
    sandbox.write(vault, "Projects/2025-01-01-1200-coach/notes/.bashrc", "");
    sandbox.write(vault, "Projects/2025-01-01-1200-coach/log.md", "Ran 5 km.\n");
    const sync = createSync(vault);
    await sync.snapshot("refs/eva/turns/s1/0/after");
    const snapshot = sandbox.git(vault, "ls-tree", "-r", "--name-only", "refs/eva/turns/s1/0/after").split("\n");
    expect(snapshot).not.toContain("Projects/2025-01-01-1200-coach/.bashrc");
    expect(snapshot).toContain("Projects/2025-01-01-1200-coach/.profile");
    const state = await sync.save();
    expect(state.status).toBe("ok");
    expect(state.withheldFiles).toEqual([]);
    const files = remoteFiles().split("\n");
    for (const name of [".bashrc", ".mcp.json", ".pi", ".gitconfig"])
      expect(files).not.toContain(`Projects/2025-01-01-1200-coach/${name}`);
    expect(files).toContain("Projects/2025-01-01-1200-coach/.profile");
    expect(files).toContain("Projects/2025-01-01-1200-coach/notes/.bashrc");
    expect(files).toContain("Projects/2025-01-01-1200-coach/log.md");
  });

  test("never commits a file in .eva/scratch/, even when the vault's .gitignore does not list it (#415)", async () => {
    sandbox.write(vault, ".eva/scratch/received/statement.pdf", "A bank statement.\n");
    sandbox.write(vault, "Methods/New.md", "Steps.\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(state.withheldFiles).toEqual([]);
    expect(remoteFiles()).toContain("Methods/New.md");
    expect(remoteFiles()).not.toContain(".eva/scratch/");
    expect(sandbox.git(vault, "log", "-1", "--format=%s")).toBe("eva: autosave (1 file)");
  });

  // An old vault map still names Scratch/, and only an old vault's .gitignore lists it (#767).
  test("in an old vault, never commits a Scratch/ file, also one that a person staged by hand", async () => {
    sandbox.write(vault, ".gitignore", "Scratch/\n");
    sandbox.write(vault, "Scratch/out/chart.png", "An image.\n");
    sandbox.git(vault, "add", "-f", "Scratch/out/chart.png");
    sandbox.write(vault, "Methods/New.md", "Steps.\n");
    await createSync(vault).save();
    expect(remoteFiles()).toContain("Methods/New.md");
    expect(remoteFiles()).not.toContain("Scratch/");
  });

  test("in a new vault, Scratch/ is the person's own folder, so its notes are committed", async () => {
    sandbox.write(vault, ".gitignore", ".eva/scratch/\n");
    sandbox.write(vault, "Scratch/notes.md", "My notes.\n");
    await createSync(vault).save();
    expect(remoteFiles()).toContain("Scratch/notes.md");
  });

  test("never commits a secret-named file in .eva/scratch/, and does not withhold it either (#767)", async () => {
    sandbox.write(vault, ".eva/scratch/key.pem", "A key.\n");
    sandbox.write(vault, "Methods/New.md", "Steps.\n");
    const state = await createSync(vault).save();
    expect(state.withheldFiles).toEqual([]);
    expect(remoteFiles()).not.toContain(".eva/scratch/");
  });

  test("saves when a staged Scratch/ file sits beside a note that was staged and then deleted", async () => {
    sandbox.write(vault, ".eva/scratch/out/chart.png", "An image.\n");
    sandbox.git(vault, "add", ".eva/scratch/out/chart.png");
    sandbox.write(vault, "Methods/Gone.md", "Draft.\n");
    sandbox.git(vault, "add", "Methods/Gone.md");
    rmSync(join(vault, "Methods/Gone.md"));
    sandbox.write(vault, "Methods/New.md", "Steps.\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(remoteFiles()).toContain("Methods/New.md");
    expect(remoteFiles()).not.toContain(".eva/scratch/");
  });

  test("keeps a scratch folder in another case out too, as Windows and macOS ignore the case", async () => {
    sandbox.write(vault, ".gitignore", "Scratch/\n");
    sandbox.write(vault, "scratch/received/statement.pdf", "A bank statement.\n");
    sandbox.write(vault, ".eva/Scratch/received/photo.jpg", "A photo.\n");
    sandbox.write(vault, "Methods/New.md", "Steps.\n");
    await createSync(vault).save();
    expect(remoteFiles()).toContain("Methods/New.md");
    expect(remoteFiles().toLowerCase()).not.toContain("scratch/");
  });

  test("commits the removal of a Scratch/ file that an old commit holds", async () => {
    sandbox.write(vault, "Scratch/old.txt", "Old.\n");
    sandbox.git(vault, "add", "Scratch/old.txt");
    sandbox.git(vault, "commit", "-q", "-m", "old");
    sandbox.git(vault, "push", "-q", "origin", "main");
    // The weekly clean deletes the file without git.
    rmSync(join(vault, "Scratch/old.txt"));
    await createSync(vault).save();
    expect(remoteFiles()).not.toContain("Scratch/");
  });

  // git add refuses an ignored path, even to record its removal (#783).
  test("in an old vault whose .gitignore lists Scratch/, commits the removal of a Scratch/ file that an old commit holds", async () => {
    sandbox.write(vault, "Scratch/old.pdf", "Old.\n");
    sandbox.git(vault, "add", "Scratch/old.pdf");
    sandbox.git(vault, "commit", "-q", "-m", "old");
    sandbox.git(vault, "push", "-q", "origin", "main");
    sandbox.write(vault, ".gitignore", "Scratch/\n");
    sandbox.write(vault, "Scratch/new.pdf", "New.\n");
    rmSync(join(vault, "Scratch/old.pdf"));
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(state.lastError).toBeNull();
    expect(remoteFiles()).not.toContain("Scratch/");
    expect(remoteFiles()).toContain(".gitignore");
  });

  test("commits the removal of a tracked file in a folder that the .gitignore lists later, beside an edit and a withheld file", async () => {
    sandbox.write(vault, "Archive/old.md", "Old.\n");
    sandbox.git(vault, "add", "Archive/old.md");
    sandbox.git(vault, "commit", "-q", "-m", "old");
    sandbox.git(vault, "push", "-q", "origin", "main");
    sandbox.write(vault, ".gitignore", "Archive/\n");
    sandbox.write(vault, "Archive/new.md", "New.\n");
    rmSync(join(vault, "Archive/old.md"));
    sandbox.write(vault, "AGENTS.md", "# Edited\n");
    // A withheld file makes the commit take only the kept paths (--only).
    sandbox.write(vault, "Toolbox/keys.md", "token ghp_" + "a".repeat(36) + "\n");
    const state = await createSync(vault).save();
    expect(state.status).toBe("ok");
    expect(state.withheldFiles).toEqual([{ path: "Toolbox/keys.md", reason: "secret" }]);
    expect(remoteFiles().split("\n").sort()).toEqual([".gitignore", "AGENTS.md"]);
    expect(sandbox.git(sandbox.remote, "show", "main:AGENTS.md")).toBe("# Edited");
  });

  test("runs one operation at a time", async () => {
    const sync = createSync(vault);
    sandbox.write(vault, "a.md", "a\n");
    const [first, second] = await Promise.all([sync.save(), sync.save()]);
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    expect(sandbox.git(vault, "rev-list", "--count", "HEAD")).toBe("2");
  });
});
