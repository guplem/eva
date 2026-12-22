import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { VaultSync } from "../../../../src/core/vault/vault-sync.ts";
import { maxScannedFileBytes } from "../../../../src/core/vault/vault-commit-rules.ts";
import { VaultSecrets } from "../../../../src/core/vault/vault-secrets.ts";
import { writeVaultKey } from "../../../../src/core/vault/secret-state.ts";
import { createVaultKey, encryptedFileLine, type VaultKeyFile } from "../../../../src/core/vault/vault-crypto.ts";
import { type ProcessRunner, systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import { createSync, remoteFiles, sandbox, vault, useVaultSyncClones } from "./vault-sync-support.ts";

useVaultSyncClones();

/** The text of a file in each commit of the remote that holds it, so no `-diff` attribute hides it. */
function remoteVersions(path: string): string[] {
  return sandbox
    .git(sandbox.remote, "rev-list", "--all")
    .split("\n")
    .filter((sha) => sha !== "")
    .map((sha) => Bun.spawnSync(["git", "show", `${sha}:${path}`], { cwd: sandbox.remote, env: gitEnvironment }))
    .filter((shown) => shown.exitCode === 0)
    .map((shown) => shown.stdout.toString());
}

describe("VaultSync and the secret files (#707)", () => {
  async function secretSync(): Promise<{ sync: VaultSync; key: VaultKeyFile }> {
    const key = await createVaultKey("correct horse battery", { logN: 10 });
    writeVaultKey(vault, key);
    const secrets = new VaultSecrets({ vaultPath: vault, machineStatePath: join(sandbox.root, "machine.json") });
    const sync = new VaultSync({
      vaultPath: vault,
      runner: systemProcessRunner,
      environment: gitEnvironment,
      now: () => new Date(2026, 9, 14, 12, 0),
      secrets,
    });
    return { sync, key };
  }

  test("a .env.local reaches the remote only encrypted, and a plain .env stays plain", async () => {
    const { sync } = await secretSync();
    sandbox.write(vault, "Projects/2025-03-02-1015-coach/.env.local", "API_KEY=sk-example\n");
    sandbox.write(vault, "Projects/2025-03-02-1015-coach/.env", "PORT=3000\n");
    const state = await sync.save();
    expect(state.withheldFiles).toEqual([]);
    const remote = (path: string): string => sandbox.git(sandbox.remote, "show", `main:${path}`);
    expect(remote("Projects/2025-03-02-1015-coach/.env.local")).toStartWith(encryptedFileLine);
    expect(remote("Projects/2025-03-02-1015-coach/.env.local")).not.toContain("sk-example");
    expect(remote("Projects/2025-03-02-1015-coach/.env")).toBe("PORT=3000");
  });

  test("a snapshot holds a secret file only encrypted", async () => {
    const { sync } = await secretSync();
    sandbox.write(vault, "Toolbox/server.pem", "PRIVATE KEY\n");
    expect(await sync.snapshot("refs/eva/turns/s1/0/before")).toBe(true);
    const kept = sandbox.git(vault, "show", "refs/eva/turns/s1/0/before:Toolbox/server.pem");
    expect(kept).toStartWith(encryptedFileLine);
    expect(kept).not.toContain("PRIVATE KEY");
  });

  test("with no key yet, a secret file stays out of the commit, plain, and says why", async () => {
    const sync = new VaultSync({
      vaultPath: vault,
      runner: systemProcessRunner,
      environment: gitEnvironment,
      now: () => new Date(2026, 9, 14, 12, 0),
      secrets: new VaultSecrets({ vaultPath: vault, machineStatePath: join(sandbox.root, "machine.json") }),
    });
    sandbox.write(vault, "Toolbox/server.pem", "PRIVATE KEY\n");
    sandbox.write(vault, "Notes/a.md", "A note.\n");
    const state = await sync.save();
    expect(state.withheldFiles).toEqual([{ path: "Toolbox/server.pem", reason: "no_vault_key" }]);
    expect(remoteFiles()).toContain("Notes/a.md");
    expect(remoteFiles()).not.toContain("Toolbox/server.pem");
  });
});

describe("VaultSync stops a plain secret before the push (#707)", () => {
  test("an agent's own commit of a plain secret is made again, encrypted, before the push", async () => {
    const key = await createVaultKey("correct horse battery", { logN: 10 });
    writeVaultKey(vault, key);
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "key");
    const sync = new VaultSync({
      vaultPath: vault,
      runner: systemProcessRunner,
      environment: gitEnvironment,
      now: () => new Date(2026, 9, 14, 12, 0),
      secrets: new VaultSecrets({ vaultPath: vault, machineStatePath: join(sandbox.root, "machine.json") }),
    });
    // An agent commits a plain secret by itself, before Eva's next save.
    sandbox.write(vault, "deploy/id.key", "PRIVATE\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "agent");
    const state = await sync.save();
    expect(state.status).toBe("ok");
    const pushed = sandbox.git(sandbox.remote, "show", "main:deploy/id.key");
    expect(pushed).toStartWith(encryptedFileLine);
    // No commit on the remote holds the plain text.
    expect(remoteVersions("deploy/id.key").join("\n")).not.toContain("PRIVATE");
  });
});

describe("VaultSync.encryptSecrets (#707)", () => {
  test("encrypts each plain secret file now, with no commit", async () => {
    const key = await createVaultKey("correct horse battery", { logN: 10 });
    writeVaultKey(vault, key);
    const sync = new VaultSync({
      vaultPath: vault,
      runner: systemProcessRunner,
      environment: gitEnvironment,
      now: () => new Date(2026, 9, 14, 12, 0),
      secrets: new VaultSecrets({ vaultPath: vault, machineStatePath: join(sandbox.root, "machine.json") }),
    });
    sandbox.write(vault, "deploy/id.key", "PRIVATE\n");
    const headBefore = sandbox.git(vault, "rev-parse", "HEAD");
    await sync.encryptSecrets();
    expect(readFileSync(join(vault, "deploy/id.key"), "utf8")).toStartWith(encryptedFileLine);
    expect(sandbox.git(vault, "rev-parse", "HEAD")).toBe(headBefore);
  });

  test("also encrypts a plain secret file that a commit already holds, such as one from before the password", async () => {
    sandbox.write(vault, "deploy/old.key", "OLD PRIVATE\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "before the password");
    const key = await createVaultKey("correct horse battery", { logN: 10 });
    writeVaultKey(vault, key);
    const sync = new VaultSync({
      vaultPath: vault,
      runner: systemProcessRunner,
      environment: gitEnvironment,
      now: () => new Date(2026, 9, 14, 12, 0),
      secrets: new VaultSecrets({ vaultPath: vault, machineStatePath: join(sandbox.root, "machine.json") }),
    });
    await sync.encryptSecrets();
    expect(readFileSync(join(vault, "deploy/old.key"), "utf8")).toStartWith(encryptedFileLine);
  });
});

describe("VaultSync checks every unpushed commit for a plain secret (review of #707)", () => {
  async function keyedSync(): Promise<VaultSync> {
    const key = await createVaultKey("correct horse battery", { logN: 10 });
    writeVaultKey(vault, key);
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "key");
    sandbox.git(vault, "push", "-q", "origin", "main");
    return new VaultSync({
      vaultPath: vault,
      runner: systemProcessRunner,
      environment: gitEnvironment,
      now: () => new Date(2026, 9, 14, 12, 0),
      secrets: new VaultSecrets({ vaultPath: vault, machineStatePath: join(sandbox.root, "machine.json") }),
    });
  }

  test("a plain secret in an earlier commit never reaches the remote, though HEAD holds it encrypted", async () => {
    const sync = await keyedSync();
    sandbox.write(vault, "deploy/id.key", "PRIVATE\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "agent");
    // A later edit: Eva's own commit then holds the file encrypted, on top of the plain one.
    sandbox.write(vault, "deploy/id.key", "PRIVATE 2\n");
    expect((await sync.save()).status).toBe("ok");
    expect(remoteVersions("deploy/id.key").join("\n")).not.toContain("PRIVATE");
    expect(sandbox.git(sandbox.remote, "show", "main:deploy/id.key")).toStartWith(encryptedFileLine);
  });

  test("a plain secret behind a conflict with the remote is taken back before the merge, so the sync never sticks", async () => {
    const sync = await keyedSync();
    const other = sandbox.clone("other-707");
    sandbox.write(other, "Notes/plan.md", "theirs\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "other");
    sandbox.git(other, "push", "-q", "origin", "main");
    sandbox.write(vault, "deploy/id.key", "PRIVATE\n");
    sandbox.write(vault, "Notes/plan.md", "mine\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "agent");
    await sync.save();
    expect(remoteVersions("deploy/id.key").join("\n")).not.toContain("PRIVATE");
    expect(sync.currentState.lastError ?? "").not.toContain("plain text");
  });
});

describe("the push check, after the second review of #707", () => {
  test("a plain secret in the very first commit of a vault never reaches an empty remote", async () => {
    const bare = join(sandbox.root, "empty-707.git");
    mkdirSync(bare);
    sandbox.git(bare, "init", "-q", "--bare", "-b", "main");
    const fresh = join(sandbox.root, "fresh-707");
    mkdirSync(fresh);
    sandbox.git(fresh, "init", "-q", "-b", "main");
    sandbox.git(fresh, "remote", "add", "origin", bare);
    writeVaultKey(fresh, await createVaultKey("correct horse battery", { logN: 10 }));
    sandbox.write(fresh, "deploy/id.key", "PRIVATE\n");
    sandbox.git(fresh, "add", "-A");
    sandbox.git(
      fresh,
      "-c",
      "user.name=Eva Test",
      "-c",
      "user.email=eva-test@example.invalid",
      "commit",
      "-q",
      "-m",
      "first",
    );
    const sync = new VaultSync({
      vaultPath: fresh,
      runner: systemProcessRunner,
      environment: gitEnvironment,
      now: () => new Date(2026, 9, 14, 12, 0),
      secrets: new VaultSecrets({ vaultPath: fresh, machineStatePath: join(sandbox.root, "machine-707.json") }),
    });
    await sync.save();
    const shown = Bun.spawnSync(["git", "show", "main:deploy/id.key"], { cwd: bare, env: gitEnvironment });
    expect(shown.stdout.toString()).not.toContain("PRIVATE");
  });

  test("a plain secret that the remote already holds does not stop the push of a merge", async () => {
    // An older Eva on another computer pushed a plain file that a default of this version matches.
    const other = sandbox.clone("other-707b");
    sandbox.write(other, "deploy/old.key", "OLD\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "older Eva");
    sandbox.git(other, "push", "-q", "origin", "main");
    writeVaultKey(vault, await createVaultKey("correct horse battery", { logN: 10 }));
    sandbox.write(vault, "Notes/mine.md", "mine\n");
    sandbox.git(vault, "add", ".eva/vault-key.json", "Notes/mine.md");
    sandbox.git(vault, "commit", "-q", "-m", "mine");
    sandbox.git(vault, "fetch", "-q", "origin");
    sandbox.git(vault, "merge", "-q", "--no-edit", "origin/main");
    const sync = new VaultSync({
      vaultPath: vault,
      runner: systemProcessRunner,
      environment: gitEnvironment,
      now: () => new Date(2026, 9, 14, 12, 0),
      secrets: new VaultSecrets({ vaultPath: vault, machineStatePath: join(sandbox.root, "machine-707b.json") }),
    });
    const state = await sync.save();
    expect(state.lastError ?? "").not.toContain("plain text");
    expect(remoteVersions("Notes/mine.md")).toContain("mine\n");
  });
});

describe("VaultSync finds plain versions on the remote (#1110)", () => {
  test("a path whose remote history holds a plain version is named, also after a rename", async () => {
    const sync = createSync(vault);
    sandbox.write(vault, "Notes/plan.md", "A plan\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "plan");
    sandbox.git(vault, "push", "-q", "origin", "main");
    // The Encrypt action renames the file: the remote then deletes the old name, and its history keeps it.
    sandbox.git(vault, "mv", "Notes/plan.md", "Notes/plan.md.eva-secret");
    sandbox.git(vault, "commit", "-q", "-m", "encrypt");
    sandbox.git(vault, "push", "-q", "origin", "main");
    expect(await sync.plainOnRemote(["Notes/plan.md", "Notes/other.md"])).toEqual(["Notes/plan.md"]);
  });

  test("a path that only unpushed commits hold, or that the remote holds only encrypted, is not named", async () => {
    const sync = createSync(vault);
    sandbox.write(vault, "Notes/new.md", "Not pushed\n");
    sandbox.write(vault, "Notes/sealed.md", `${encryptedFileLine}\neva-encrypted-v1 0123456789abcdef\nAAAA\n`);
    sandbox.git(vault, "add", "Notes/sealed.md");
    sandbox.git(vault, "commit", "-q", "-m", "sealed");
    sandbox.git(vault, "push", "-q", "origin", "main");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "new");
    expect(await sync.plainOnRemote(["Notes/new.md", "Notes/sealed.md"])).toEqual([]);
  });

  test("a vault with no remote branch names nothing", async () => {
    const fresh = join(sandbox.root, "no-remote-1110");
    mkdirSync(fresh);
    sandbox.git(fresh, "init", "-q", "-b", "main");
    sandbox.write(fresh, "plan.md", "A plan\n");
    sandbox.git(fresh, "add", "-A");
    sandbox.git(fresh, "commit", "-q", "-m", "plan");
    expect(await createSync(fresh).plainOnRemote(["plan.md"])).toEqual([]);
  });
});

describe("VaultSync answers null when git cannot read the remote history (review of #1110)", () => {
  function failing(step: string): ProcessRunner {
    return {
      run: (command, options) =>
        command.includes(step)
          ? Promise.resolve({ exitCode: -1, stdout: "", stderr: "timed out" })
          : systemProcessRunner.run(command, options),
    };
  }

  function pushedPlan(): void {
    sandbox.write(vault, "Notes/plan.md", "A plan\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "plan");
    sandbox.git(vault, "push", "-q", "origin", "main");
  }

  for (const step of ["log", "ls-tree", "cat-file"])
    test(`a failed git ${step} is no answer, not a "no"`, async () => {
      pushedPlan();
      expect(await createSync(vault, { runner: failing(step) }).plainOnRemote(["Notes/plan.md"])).toBeNull();
    });
});

describe("an empty plain version holds no secret (second review of #1110)", () => {
  test("a path whose only plain version on the remote is empty is not named", async () => {
    sandbox.write(vault, ".env.secrets", "");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "empty");
    sandbox.git(vault, "push", "-q", "origin", "main");
    expect(await createSync(vault).plainOnRemote([".env.secrets"])).toEqual([]);
  });
});

describe("a large version on the remote (second review of #1110)", () => {
  test("is not read whole while the sync waits: it counts as plain, the safe side", async () => {
    sandbox.write(vault, "scan.pdf", "x".repeat(maxScannedFileBytes + 1));
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "scan");
    sandbox.git(vault, "push", "-q", "origin", "main");
    expect(await createSync(vault).plainOnRemote(["scan.pdf"])).toEqual(["scan.pdf"]);
  });
});
