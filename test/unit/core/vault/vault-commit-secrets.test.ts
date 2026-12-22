import { afterEach, beforeEach, expect, test } from "bun:test";
import { VaultBranches } from "../../../../src/core/vault/vault-branches.ts";
import { CommitSecrets } from "../../../../src/core/vault/vault-commit-secrets.ts";
import { VaultCommits, type SecretFileGuard } from "../../../../src/core/vault/vault-commits.ts";
import { VaultGit } from "../../../../src/core/vault/vault-git.ts";
import { SyncState } from "../../../../src/core/vault/vault-sync-state.ts";
import { type ProcessRunner, systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { createGitSandbox, gitEnvironment, gitHookTimeoutMs, type GitSandbox } from "../../../support/git-sandbox.ts";
import { fakeGit } from "../../../support/fake-git.ts";

let sandbox: GitSandbox;
let vault: string;
/** A `.key` file is a plain secret until it starts with "sealed". The round seals it in place. */
const secrets: SecretFileGuard = {
  round: () => (path) => {
    if (path.endsWith(".key")) sandbox.write(vault, path, "sealed\n");
    return null;
  },
  isPlainSecret: (path, bytes) => path.endsWith(".key") && !new TextDecoder().decode(bytes).startsWith("sealed"),
};

beforeEach(() => {
  sandbox = createGitSandbox();
  vault = sandbox.clone("vault");
}, gitHookTimeoutMs);
afterEach(() => {
  sandbox.dispose();
}, gitHookTimeoutMs);

function create(
  guard: SecretFileGuard | undefined,
  runner: ProcessRunner = systemProcessRunner,
): { check: CommitSecrets; state: SyncState } {
  const state = new SyncState();
  const git = new VaultGit({ vaultPath: vault, runner, environment: gitEnvironment });
  const shared = { vaultPath: vault, git, state, now: () => new Date(0), secrets: guard };
  const parts = { branches: new VaultBranches(shared), commits: new VaultCommits(shared) };
  return { check: new CommitSecrets({ ...shared, ...parts }), state };
}

function commitKey(): void {
  sandbox.write(vault, "server.key", "plain\n");
  sandbox.git(vault, "add", "-A");
  sandbox.git(vault, "commit", "-q", "-m", "a key");
}

test("makes an unpushed commit with a plain secret again, encrypted", async () => {
  commitKey();
  expect(await create(secrets).check.encryptUnpushedSecrets("main")).toBe(true);
  expect(sandbox.git(vault, "show", "HEAD:server.key")).toBe("sealed");
  expect(sandbox.git(vault, "log", "--format=%s", "origin/main..HEAD")).toBe("eva: autosave (1 file)");
});

test("stops the push when the secret stays plain, and names the file", async () => {
  commitKey();
  const { check, state } = create({ ...secrets, round: () => () => null });
  expect(await check.encryptUnpushedSecrets("main")).toBe(false);
  expect(state.current.lastError).toContain("server.key in plain text");
});

test("stops the push when git cannot list the commits, and checks nothing with no secret files", async () => {
  const failing = fakeGit({ "rev-list": { exitCode: 1 }, log: { exitCode: 1 } }).runner;
  const { check, state } = create(secrets, failing);
  expect(await check.encryptUnpushedSecrets("main")).toBe(false);
  expect(state.current.lastError).toContain("could not check the unpushed commits");
  expect(await create(undefined, failing).check.encryptUnpushedSecrets("main")).toBe(true);
});

test("names a path only when the remote holds its plain version", async () => {
  commitKey();
  const { check } = create(secrets);
  expect(await check.plainOnRemote(["server.key"])).toEqual([]);
  sandbox.git(vault, "push", "-q", "origin", "HEAD:main");
  expect(await check.plainOnRemote(["server.key", "other.key"])).toEqual(["server.key"]);
});
