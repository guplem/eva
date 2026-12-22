import { afterEach, beforeEach } from "bun:test";
import { VaultSync } from "../../../../src/core/vault/vault-sync.ts";
import type { Logger } from "../../../../src/shared/logger.ts";
import { type ProcessRunner, systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { createGitSandbox, gitEnvironment, type GitSandbox, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";

export function createSync(
  path: string,
  seams: { runner?: ProcessRunner; logger?: Logger; environment?: Record<string, string> } = {},
): VaultSync {
  return new VaultSync({
    vaultPath: path,
    runner: seams.runner ?? systemProcessRunner,
    environment: seams.environment ?? gitEnvironment,
    now: () => new Date(2026, 9, 14, 12, 0),
    ...(seams.logger === undefined ? {} : { logger: seams.logger }),
  });
}

export function remoteFiles(): string {
  return sandbox.git(sandbox.remote, "ls-tree", "-r", "--name-only", "main");
}

export let sandbox: GitSandbox;
export let vault: string;
export let other: string;

/** Gives each test a git sandbox with the vault and a second clone of the same remote. */
export function useVaultSyncClones(): void {
  beforeEach(() => {
    sandbox = createGitSandbox();
    vault = sandbox.clone("vault");
    other = sandbox.clone("other");
  }, gitHookTimeoutMs);
  afterEach(() => {
    sandbox.dispose();
  }, gitHookTimeoutMs);
}
