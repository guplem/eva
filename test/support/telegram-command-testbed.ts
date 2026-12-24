/**
 * The shared setup of the Telegram command tests (`telegram-<command>.test.ts`): a vault clone with
 * its remote, a home folder, a fake Telegram, one Eva and a bot. Each file calls
 * `useTelegramTestbed()` once. The tests read the live bindings, and change `eva` only through
 * `startEva`.
 */
import { afterEach, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../src/core/eva.ts";
import type { EvaOptions } from "../../src/core/eva-options.ts";
import { defaultConfig, type EvaConfig, homePaths } from "../../src/core/settings/home.ts";
import { HttpTelegramApi } from "../../src/frontends/telegram/telegram-api.ts";
import { TelegramBot, type TelegramBotOptions } from "../../src/frontends/telegram/telegram-bot.ts";
import { systemProcessRunner } from "../../src/shared/process-runner.ts";
import type { EngineEventPayload } from "../../src/shared/events.ts";
import { FakeEngine, type FakeTurnScript } from "./fake-engine.ts";
import { fakeGh } from "./fake-gh.ts";
import { FakeTelegram } from "./fake-telegram.ts";
import { createGitSandbox, gitEnvironment, type GitSandbox, gitHookTimeoutMs } from "./git-sandbox.ts";
import { testVaultKeyText } from "./vault-key.ts";

export const owner = 4242;
export let sandbox: GitSandbox;
export let home: string;
export let telegram: FakeTelegram;
export let engine: FakeEngine;
export let eva: Eva;
export let clock: Date;
let running: Eva | null = null;

export function vaultPath(): string {
  return join(sandbox.root, "vault");
}

export function setClock(now: Date): void {
  clock = now;
}

/** Stops the Eva of the test, if any, and starts a new one with this engine script. */
export function startEva(
  script?: FakeTurnScript,
  options: Partial<EvaOptions> = {},
  overrides: Partial<EvaConfig> = {},
): Eva {
  running?.stop();
  engine = new FakeEngine(script);
  eva = new Eva({
    ...options,
    paths: homePaths(home),
    config: {
      ...defaultConfig,
      vaultPath: vaultPath(),
      timeZone: "UTC",
      // The turn sync runs git many times, and git is slow on Windows (#203).
      sync: { ...defaultConfig.sync, enabled: false },
      // A chat name is one more model call after a turn, which a test that counts calls would see (#1288).
      chatNames: { ...defaultConfig.chatNames, enabled: false },
      ...overrides,
    },
    secrets: options.secrets ?? {},
    engines: [engine],
    // A real gh asks GitHub about the local test remote, which is slow.
    runner: options.runner ?? fakeGh(systemProcessRunner),
    processEnvironment: gitEnvironment,
    now: () => clock,
    basePrompt: "Base.",
    gatherMs: 5,
  });
  running = eva;
  return eva;
}

/** Starts an Eva whose model calls fail, so the explanation of an approval sends no extra edit. */
export function startEvaWithoutModelCalls(script?: FakeTurnScript): Eva {
  // An engine of its own counts the turns, so a model call takes no turn number.
  const turns = new FakeEngine(script);
  return startEva((request) =>
    request.mode === "model-call" ? [{ kind: "turn_failed", reason: "no login" }] : turns.runTurn(request),
  );
}

/** A turn that runs until it is stopped. */
export async function* untilStopped(request: Parameters<FakeTurnScript>[0]): AsyncIterable<EngineEventPayload> {
  await new Promise<void>((resolve) => {
    request.signal.addEventListener("abort", () => {
      resolve();
    });
  });
  yield { kind: "turn_failed", reason: "The turn was stopped." };
}

export function createBot(allowedChatId: number = owner, extra: Partial<TelegramBotOptions> = {}): TelegramBot {
  return new TelegramBot({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    eva,
    statePath: join(home, "state", "telegram.json"),
    allowedChatId,
    allowedUserId: null,
    pairingCode: "PAIR-1234",
    onPaired: () => undefined,
    pollTimeoutSeconds: 0,
    // These tests check the classic messages; telegram-rich.test.ts checks the rich ones.
    classicMessages: () => true,
    typingIntervalMs: 20,
    clock: { now: () => clock },
    sleep: () => Promise.resolve(),
    ...extra,
  });
}

/** Polls until a condition holds. The limit stays below the 30-second test timeout. */
export async function settle(bot: TelegramBot, until: () => boolean): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && !until()) {
    await bot.pollOnce();
    await Bun.sleep(10);
  }
  if (!until()) throw new Error("the expected Telegram call never came");
}

/** Polls for a time, for a check that nothing more comes. */
export async function pollFor(bot: TelegramBot, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    await bot.pollOnce();
    await Bun.sleep(10);
  }
}

/** The reply markup of the last message whose text holds `part`, as JSON. */
export function markupOf(part: string): string {
  const call = telegram.callsTo("sendMessage").findLast((candidate) => String(candidate.params["text"]).includes(part));
  return JSON.stringify(call?.params["reply_markup"] ?? null);
}

export function useTelegramTestbed(): void {
  beforeEach(() => {
    sandbox = createGitSandbox();
    const vault = sandbox.clone("vault");
    sandbox.write(vault, ".eva/assistant.md", "# You are Eva\n");
    sandbox.write(vault, ".eva/vault-key.json", testVaultKeyText);
    // With no projects folder or no note, a warning would reach the chat (#1183).
    sandbox.write(vault, "Projects/.gitkeep", "");
    sandbox.write(vault, "Life/About me.md", "---\nname: Alex\n---\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "eva");
    sandbox.git(vault, "push", "-q", "origin", "main");
    home = mkdtempSync(join(tmpdir(), "eva-telegram-command-"));
    telegram = new FakeTelegram();
    clock = new Date("2026-10-14T10:30:00Z");
    startEva();
  }, gitHookTimeoutMs);
  afterEach(async () => {
    for (const session of eva.sessions.list()) eva.sessions.stop(session.id);
    await eva.idle();
    eva.stop();
    running = null;
    telegram.stop();
    sandbox.dispose();
    rmSync(home, { recursive: true, force: true });
  }, gitHookTimeoutMs);
}
