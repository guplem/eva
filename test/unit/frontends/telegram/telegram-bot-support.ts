import { afterEach, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import type { EvaOptions } from "../../../../src/core/eva-options.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import type { RemoteAccess, RemoteAccessControl } from "../../../../src/core/remote-access/remote-access.ts";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramBot, type TelegramBotOptions } from "../../../../src/frontends/telegram/telegram-bot.ts";
import type { LogLevel } from "../../../../src/shared/logger.ts";
import { type ProcessRunner, systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";
import { createGitSandbox, gitEnvironment, type GitSandbox, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";
import { testVaultKeyText } from "../../../support/vault-key.ts";

export const owner = 4242;

export const readNote = {
  kind: "tool_started",
  toolUseId: "t1",
  name: "Read",
  category: "tool",
  summary: "Read Methods/Plan.md",
} as const;

export let sandbox: GitSandbox;

export let home: string;

export let telegram: FakeTelegram;

export let engine: FakeEngine;

export let eva: Eva;

export let paired: number[];

export let sleeps: number[];

export let logs: { level: LogLevel; message: string }[];

export let explanationCalls: number;

export function createEva(
  script?: FakeTurnScript,
  // A real gh asks GitHub about the local test remote, so a project work report waited up to its
  // 20-second timeout on a slow Windows runner, and the test that waits for the report failed.
  runner: ProcessRunner = fakeGh(systemProcessRunner),
  extra: Partial<EvaOptions> = {},
  vaultPath: string | null = sandbox.root + "/vault",
): void {
  const fallback = new FakeEngine(script);
  engine = new FakeEngine((request, turnNumber) => {
    // An approval asks for its explanation, so a test that counts edits gets none by default (#1338).
    if (request.mode === "model-call" && request.prompt.startsWith("Explain this")) {
      explanationCalls += 1;
      const explain = knobs.explanation();
      return explain === null ? [{ kind: "turn_failed", reason: "no login" }] : explain(request, turnNumber);
    }
    return fallback.runTurn(request);
  });
  eva = new Eva({
    ...extra,
    paths: homePaths(home),
    // The turn sync runs git many times, and git is slow on Windows (#203).
    // The sync tests of the bot use /sync and /conflicts, which run with the setting off too.
    config: {
      ...defaultConfig,
      vaultPath,
      timeZone: "UTC",
      sync: { ...defaultConfig.sync, enabled: false },
      chatNames: { ...defaultConfig.chatNames, enabled: knobs.chatNamesOn() },
    },
    secrets: extra.secrets ?? {},
    engines: [engine],
    runner,
    processEnvironment: gitEnvironment,
    now: () => knobs.clock(),
    basePrompt: "Base.",
    gatherMs: 5,
  });
}

export function createBot(allowedChatId: number | null = owner, extra: Partial<TelegramBotOptions> = {}): TelegramBot {
  // A bot can still retry an alert after its test ends. It must record into its own test's lists,
  // or it changes the result of the next test.
  const ownSleeps = sleeps;
  const ownLogs = logs;
  return new TelegramBot({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    eva,
    statePath: join(home, "state", "telegram.json"),
    allowedChatId,
    allowedUserId: null,
    pairingCode: "PAIR-1234",
    onPaired: (chatId) => paired.push(chatId),
    pollTimeoutSeconds: 0,
    // These tests check the classic messages; telegram-rich.test.ts checks the rich ones.
    classicMessages: () => true,
    typingIntervalMs: 20,
    clock: { now: () => knobs.clock() },
    sleep: (ms) => {
      ownSleeps.push(ms);
      return Promise.resolve();
    },
    logger: { log: (level, message) => ownLogs.push({ level, message }) },
    ...extra,
  });
}

/**
 * The wait for a Telegram call. A turn chain with git on a busy Windows runner can take more than
 * 5 seconds, so the limit is a time below the 30-second test timeout, not a count of polls.
 */
const settleLimitMs = 20_000;

export async function settle(bot: TelegramBot, until: () => boolean): Promise<void> {
  const deadline = Date.now() + settleLimitMs;
  while (Date.now() < deadline && !until()) {
    await bot.pollOnce();
    await Bun.sleep(10);
  }
  if (!until()) throw new Error("the expected Telegram call never came");
}

/** A Tailscale address that stays as it is, for a test that only reads it. */
export function fixedRemoteAccess(access: RemoteAccess): RemoteAccessControl {
  return {
    current: () => access,
    refresh: () => Promise.resolve(access),
    install: () => Promise.resolve(access),
    signIn: () => Promise.resolve(access),
  };
}

/** What each test file keeps for itself, since its tests change it. */
export interface TelegramKnobs {
  clock: () => Date;
  chatNamesOn: () => boolean;
  explanation: () => FakeTurnScript | null;
}

let knobs: TelegramKnobs;

/** Gives each test an Eva on a vault clone, a fake Telegram and a home folder. `given` is the state that the file keeps. */
export function useTelegramBot(given: TelegramKnobs): void {
  beforeEach(() => {
    knobs = given;
    explanationCalls = 0;
    sandbox = createGitSandbox();
    const vault = sandbox.clone("vault");
    sandbox.write(vault, ".eva/assistant.md", "# You are Eva\n");
    sandbox.write(vault, ".eva/vault-key.json", testVaultKeyText);
    // A shared location goes into this note. With no note, a problem alert would reach the chat.
    // With no projects folder, the missing places warning would reach the chat too (#1183).
    sandbox.write(vault, "Projects/.gitkeep", "");
    sandbox.write(vault, "Life/About me.md", "---\nname: Alex\n---\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "eva");
    sandbox.git(vault, "push", "-q", "origin", "main");
    home = mkdtempSync(join(tmpdir(), "eva-telegram-"));
    telegram = new FakeTelegram();
    paired = [];
    sleeps = [];
    logs = [];
    createEva();
  }, gitHookTimeoutMs);
  afterEach(async () => {
    await eva.idle();
    eva.stop();
    telegram.stop();
    sandbox.dispose();
    rmSync(home, { recursive: true, force: true });
  }, gitHookTimeoutMs);
}
