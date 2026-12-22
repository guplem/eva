import { afterEach, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../src/core/settings/home.ts";
import { systemProcessRunner } from "../../src/shared/process-runner.ts";
import { FakeEngine } from "./fake-engine.ts";
import { fakeGh } from "./fake-gh.ts";
import { createGitSandbox, gitEnvironment, type GitSandbox, gitHookTimeoutMs } from "./git-sandbox.ts";

export let sandbox: GitSandbox;
export let vault: string;
export let home: string;
export let eva: Eva;
export let engine: FakeEngine;

/** Gives each test an Eva on a vault clone that holds one project, and stops her after the test. */
export function useEvaWithExampleProject(): void {
  beforeEach(() => {
    sandbox = createGitSandbox();
    vault = sandbox.clone("vault");
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n`,
    );
    home = mkdtempSync(join(tmpdir(), "eva-settings-"));
    engine = new FakeEngine();
    eva = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: { telegramBotToken: "123:abc-telegram-token-value" },
      engines: [engine],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      gatherMs: 5,
    });
  }, gitHookTimeoutMs);
  afterEach(() => {
    eva.stop();
    sandbox.dispose();
    rmSync(home, { recursive: true, force: true });
  }, gitHookTimeoutMs);
}
