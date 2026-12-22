import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultConfig, homePaths, type EvaConfig, type EvaSecrets } from "../../../../src/core/settings/home.ts";
import { LiveSettings } from "../../../../src/core/settings/live-settings.ts";
import { Setup, type SetupOptions } from "../../../../src/core/setup/setup.ts";
import type { ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";

let home: string;
let vault: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-setup-"));
  vault = join(home, "notes");
  mkdirSync(vault);
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const noProgram: ProcessRunner = { run: () => Promise.resolve({ exitCode: 1, stdout: "", stderr: "no program" }) };

function make(
  config: Partial<EvaConfig> = {},
  secrets: EvaSecrets = {},
  overrides: Partial<SetupOptions> = {},
): { setup: Setup; live: LiveSettings } {
  const paths = homePaths(home);
  const startConfig: EvaConfig = { ...defaultConfig, ...config };
  const live = new LiveSettings({
    paths,
    config: startConfig,
    secrets,
    redactor: new Redactor(),
    readVaultRemote: () => Promise.resolve(null),
    engines: [],
  });
  const setup = new Setup({
    paths,
    startConfig,
    startSecrets: secrets,
    live,
    facts: { paths, processEnvironment: {} },
    runner: noProgram,
    engineNames: ["claude-code"],
    newEngines: () => [],
    uvRuns: () => Promise.reject(new Error("nothing needs uv")),
    remoteAccess: () => null,
    deviceCount: () => 0,
    checkResults: () => new Map(),
    redact: (text) => text,
    ...overrides,
  });
  return { setup, live };
}

const stepState = (setup: Setup, key: string): string | undefined =>
  setup.progress().find((step) => step.key === key)?.state;

describe("Setup", () => {
  test("an empty vault folder is no vault yet", () => {
    const { setup } = make({ vaultPath: vault });
    expect(stepState(setup, "vault")).toBe("missing");
    writeFileSync(join(vault, "AGENTS.md"), "");
    expect(stepState(setup, "vault")).toBe("done");
  });

  test("a Claude token saved since the start asks for a restart, not for a login", () => {
    writeFileSync(join(vault, "AGENTS.md"), "");
    const { setup, live } = make({ vaultPath: vault });
    expect(setup.chatBlocker(setup.progress())).toBe("engine");
    live.saveSecret("claudeOauthToken", "example-claude-token");
    expect(setup.chatBlocker(setup.progress())).toBe("restart");
  });

  test("an engine installed since the start waits for a restart", async () => {
    expect((await make().setup.state()).restartNeeded).toBe(false);
    const state = await make({}, {}, { newEngines: () => ["pi"] }).setup.state();
    expect(state).toMatchObject({ restartNeeded: true, installedEngines: ["pi"] });
  });

  test("only a Google account asks whether uv runs", async () => {
    expect((await make().setup.state()).uvMissing).toBe(false);
    const google = { ...defaultConfig.google, email: "person@example.com" };
    const { setup } = make({ google }, {}, { uvRuns: () => Promise.resolve(false) });
    expect((await setup.state()).uvMissing).toBe(true);
  });

  test("a config file that Eva cannot read keeps the vault of the running Eva", () => {
    writeFileSync(join(vault, "AGENTS.md"), "");
    const { setup } = make({ vaultPath: vault });
    writeFileSync(homePaths(home).config, "{ broken");
    expect(stepState(setup, "vault")).toBe("done");
  });
});
