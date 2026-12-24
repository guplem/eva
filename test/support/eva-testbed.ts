/**
 * The shared setup of the `test/unit/core/eva*.test.ts` files: a vault clone with its remote, a home
 * folder, a clock, and a helper that starts one Eva. The tests of Eva were one file, and it took
 * 400 s on a Windows runner, so they are now several files that run in parallel (#1043).
 *
 * Each file calls `useEvaTestbed()` once. The tests read `vault`, `home`, `sandbox`, `clock` and `eva`
 * directly: these are live bindings, so each test sees the values of its own `beforeEach`. A test
 * changes `eva` and `clock` only through `setEva` and `setClock`.
 */
import { afterAll, afterEach, beforeAll, beforeEach } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../src/core/eva.ts";
import type { EvaOptions } from "../../src/core/eva-options.ts";
import { defaultConfig, homePaths, type EvaConfig } from "../../src/core/settings/home.ts";
import { systemProcessRunner } from "../../src/shared/process-runner.ts";
import { FakeEngine } from "./fake-engine.ts";
import { fakeGh } from "./fake-gh.ts";
import {
  createGitSandbox,
  gitEnvironment,
  type GitSandbox,
  gitHookTimeoutMs,
  prepareGitTemplate,
} from "./git-sandbox.ts";
import { testVaultKeyText } from "./vault-key.ts";
import { newestStructureVersion } from "../../src/core/vault/vault-structure.ts";
import { lifeKindPlaces, lifeKinds } from "../../src/shared/life-kinds.ts";

export let sandbox: GitSandbox;
export let vault: string;
export let home: string;
export let eva: Eva | null;
export let clock: Date;
/** Every Eva of the test: a test of a restart starts more than one. */
let started: Eva[] = [];

/** Makes `instance` the Eva that the next `afterEach` stops, and returns it. */
export function setEva<Instance extends Eva | null>(instance: Instance): Instance {
  eva = instance;
  if (instance !== null) started.push(instance);
  return instance;
}

export function setClock(now: Date): void {
  clock = now;
}

// The turn sync runs git many times, and git is slow on Windows (#203). A test of the sync turns it on.
export const syncOff = { ...defaultConfig.sync, enabled: false };
export const syncOn = { ...defaultConfig.sync, enabled: true };
// A chat name is one more model call after a turn, which a test that counts calls or events would see (#1288).
const namesOff = { ...defaultConfig.chatNames, enabled: false };

export function config(overrides: Partial<EvaConfig> = {}): EvaConfig {
  return {
    ...defaultConfig,
    vaultPath: vault,
    timeZone: "Europe/Madrid",
    sync: syncOff,
    chatNames: namesOff,
    ...overrides,
  };
}

export function start(engine: FakeEngine, overrides: Partial<EvaConfig> = {}, options: Partial<EvaOptions> = {}): Eva {
  const instance = new Eva({
    ...options,
    paths: homePaths(home),
    config: config(overrides),
    secrets: options.secrets ?? { claudeOauthToken: "oauth-token-value-for-tests" },
    engines: [engine],
    // A real gh asks GitHub about the local test remote. On a slow runner, the project work report
    // waited up to its 20-second timeout, so the test that waits for the report failed.
    runner: options.runner ?? fakeGh(systemProcessRunner),
    processEnvironment: gitEnvironment,
    now: () => clock,
    basePrompt: "Base.",
    gatherMs: 5,
  });
  setEva(instance);
  // A clone of a local test remote is unknown to the trust store: answer its trust question with no.
  instance.sessions.subscribe((event) => {
    if (event.kind === "approval_needed") instance.sessions.answerApproval(event.requestId, "deny");
  });
  return instance;
}

/** An engine whose chats answer "ok", and whose model calls say that every chat has finished. */
export function finishingEngine(): FakeEngine {
  return new FakeEngine((request) => FakeEngine.answer(request, request.mode === "model-call" ? "FINISHED" : "ok"));
}

export async function waitFor(condition: () => boolean, timeoutMs = 4_000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timed out");
    await Bun.sleep(10);
  }
}

/** Records the newest vault structure, with the Life kind folders that it needs (#1183). */
export function useNewestStructure(): void {
  sandbox.write(vault, ".eva/vault-structure.json", JSON.stringify({ version: newestStructureVersion }));
  for (const kind of lifeKinds) sandbox.write(vault, `${lifeKindPlaces[kind].folder}/AGENTS.md`, `# ${kind}\n`);
}

/** Gives each test of the calling file a fresh vault, home and clock, and stops its Eva after it. */
export function useEvaTestbed(): void {
  // The seeded remote has a hook of its own. In one hook with the vault, the git processes of the first test took
  // more than the time limit on a slow Windows CI runner, and the test failed.
  beforeAll(prepareGitTemplate, gitHookTimeoutMs);
  const homes: string[] = [];
  beforeEach(() => {
    sandbox = createGitSandbox();
    vault = sandbox.clone("vault");
    sandbox.write(vault, ".eva/assistant.md", "# You are Eva\n");
    sandbox.write(vault, ".eva/vault-key.json", testVaultKeyText);
    // The places that a vault of structure 2 needs, so no test sees the missing places warning (#1183).
    sandbox.write(vault, "Projects/.gitkeep", "");
    sandbox.write(vault, "Life/About me.md", "---\nname: Alex\n---\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "eva files");
    sandbox.git(vault, "push", "-q", "origin", "main");
    home = mkdtempSync(join(tmpdir(), "eva-home-"));
    homes.push(home);
    eva = null;
    started = [];
    clock = new Date("2026-10-14T10:30:00Z");
  }, gitHookTimeoutMs);
  afterEach(async () => {
    await eva?.idle();
    eva?.stop();
    // The start encrypts the secret files in the background. The vault steps run one by one, so this one ends last.
    for (const instance of started) await instance.vault.exclusive(() => undefined);
    sandbox.dispose();
    rmSync(home, { recursive: true, force: true });
  }, gitHookTimeoutMs);
  afterAll(() => {
    // Work that Eva started and no teardown waited for writes its state later, and so makes the folder again.
    const left = homes.filter((folder) => existsSync(folder));
    const files = left.flatMap((folder) => readdirSync(folder, { recursive: true, encoding: "utf8" }));
    for (const folder of left) rmSync(folder, { recursive: true, force: true });
    if (left.length > 0) throw new Error(`Eva wrote to a home after the end of its test: ${files.join(", ")}`);
  });
}
