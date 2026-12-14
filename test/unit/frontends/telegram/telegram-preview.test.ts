import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramBot, type TelegramBotOptions } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";
import { createGitSandbox, gitEnvironment, type GitSandbox, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";
import { testVaultKeyText } from "../../../support/vault-key.ts";

// The bot with the live preview (#1383): drafts while Eva writes, Stop, and the received sign.
const owner = 4242;
let sandbox: GitSandbox;
let home: string;
let telegram: FakeTelegram;
let engine: FakeEngine;
let eva: Eva;
/** Ends the turns that wait in `writesThenWaits`. */
let release: () => void;

function createEva(script?: FakeTurnScript): void {
  const fallback = new FakeEngine(script);
  engine = new FakeEngine((request) =>
    request.mode === "model-call" ? [{ kind: "turn_failed", reason: "no login" }] : fallback.runTurn(request),
  );
  eva = new Eva({
    paths: homePaths(home),
    config: {
      ...defaultConfig,
      vaultPath: sandbox.root + "/vault",
      timeZone: "UTC",
      sync: { ...defaultConfig.sync, enabled: false },
      chatNames: { ...defaultConfig.chatNames, enabled: false },
    },
    secrets: {},
    engines: [engine],
    runner: fakeGh(systemProcessRunner),
    processEnvironment: gitEnvironment,
    now: () => new Date("2026-10-14T10:30:00Z"),
    basePrompt: "Base.",
    gatherMs: 5,
  });
}

/** A turn that writes a piece, waits for the test or a stop, then gives its answer. */
const writesThenWaits: FakeTurnScript = async function* (request) {
  yield { kind: "text_delta", text: "Partial answer so far, ", startsBlock: true };
  yield { kind: "text_delta", text: "and it grows. " };
  const stopped = await new Promise<boolean>((resolve) => {
    release = () => {
      resolve(false);
    };
    request.signal.addEventListener("abort", () => {
      resolve(true);
    });
  });
  if (stopped) {
    yield { kind: "turn_failed", reason: "The turn was stopped." };
    return;
  }
  yield* FakeEngine.answer(request, "The whole answer.");
};

function createBot(extra: Partial<TelegramBotOptions> = {}, allowedChatId = owner): TelegramBot {
  return new TelegramBot({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    eva,
    statePath: join(home, "state", "telegram.json"),
    allowedChatId,
    allowedUserId: null,
    pairingCode: "PAIR-1234",
    onPaired: () => undefined,
    pollTimeoutSeconds: 0,
    typingIntervalMs: 1_000,
    sleep: (ms) => Bun.sleep(Math.min(ms, 20)),
    ...extra,
  });
}

/** Eva's answers, as classic messages or as rich messages: the preview tests do not care which. */
function answers(): string[] {
  return [...telegram.sentTexts(), ...telegram.sentRichMarkdown().map((text) => text.trim())];
}

async function settle(bot: TelegramBot, until: () => boolean, limitMs = 10_000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline && !until()) {
    await bot.pollOnce();
    await Bun.sleep(10);
  }
  if (!until()) throw new Error("the expected state never came");
}

const draftTexts = (): string[] => telegram.drafts().map((call) => String(call.params["text"]));

beforeEach(() => {
  sandbox = createGitSandbox();
  const vault = sandbox.clone("vault");
  sandbox.write(vault, ".eva/assistant.md", "# You are Eva\n");
  sandbox.write(vault, ".eva/vault-key.json", testVaultKeyText);
  sandbox.write(vault, "Projects/.gitkeep", "");
  sandbox.git(vault, "add", "-A");
  sandbox.git(vault, "commit", "-q", "-m", "eva");
  sandbox.git(vault, "push", "-q", "origin", "main");
  home = mkdtempSync(join(tmpdir(), "eva-telegram-preview-"));
  telegram = new FakeTelegram();
  release = () => undefined;
}, gitHookTimeoutMs);
afterEach(async () => {
  release();
  await eva.idle();
  eva.stop();
  telegram.stop();
  sandbox.dispose();
  rmSync(home, { recursive: true, force: true });
}, gitHookTimeoutMs);

test("a private chat shows the answer as it grows, then gets the answer as a message, and no ghost after it", async () => {
  createEva(writesThenWaits);
  const bot = createBot();
  telegram.sendText(owner, "Tell me");
  await settle(bot, () => draftTexts().some((text) => text.includes("Partial answer")));
  expect(telegram.callsTo("sendChatAction")).toEqual([]);
  expect(telegram.callsTo("getUpdates")[0]?.params["allowed_updates"]).toContain("stopped_message_generation");
  release();
  await settle(bot, () => answers().includes("The whole answer."));
  const lastMessage = telegram.calls.findLastIndex((call) => call.method === "sendMessage");
  await settle(bot, () => false, 1_500).catch(() => undefined);
  const after = telegram.calls.slice(lastMessage).filter((call) => call.method === "sendMessageDraft");
  expect(after).toEqual([]);
  await bot.stop();
}, 30_000);

test("Stop on the preview stops the turn of its draft; an unknown draft stops nothing", async () => {
  createEva(writesThenWaits);
  const bot = createBot();
  telegram.sendText(owner, "Work for long");
  await settle(bot, () => telegram.drafts().length > 0);
  const draftId = Number(telegram.drafts().at(-1)?.params["draft_id"]);
  telegram.tapStop(owner, draftId + 12345);
  telegram.tapStop(owner + 1, draftId);
  await settle(bot, () => false, 300).catch(() => undefined);
  expect(telegram.sentTexts()).not.toContain("Stopping.");
  // Telegram may report a thread id for the main chat: the draft id names the turn.
  telegram.tapStop(owner, draftId, 777);
  await settle(bot, () => telegram.sentTexts().includes("Stopped."));
  expect(telegram.sentTexts()).toContain("Stopping.");
  await bot.stop();
}, 30_000);

test("the classic setting keeps typing and sends no draft", async () => {
  createEva(writesThenWaits);
  const bot = createBot({ classicMessages: () => true });
  telegram.sendText(owner, "Tell me");
  await settle(bot, () => telegram.callsTo("sendChatAction").length > 0);
  release();
  await settle(bot, () => answers().includes("The whole answer."));
  expect(telegram.drafts()).toEqual([]);
  await bot.stop();
}, 30_000);

test("a group keeps typing, as Telegram shows drafts only in a private chat", async () => {
  const group = -100555;
  createEva(writesThenWaits);
  const bot = createBot({}, group);
  telegram.sendText(group, "Tell me");
  await settle(bot, () => telegram.callsTo("sendChatAction").length > 0);
  expect(telegram.drafts()).toEqual([]);
  release();
  await settle(bot, () => answers().includes("The whole answer."));
  await bot.stop();
}, 30_000);

test("a refused draft falls back to typing at once, and the answer still comes", async () => {
  createEva(writesThenWaits);
  telegram.failNext("sendMessageDraft", 400, "Bad Request: method not available", 1);
  const bot = createBot();
  telegram.sendText(owner, "Tell me");
  await settle(bot, () => telegram.callsTo("sendChatAction").length > 0);
  release();
  await settle(bot, () => answers().includes("The whole answer."));
  expect(telegram.drafts()).toHaveLength(1);
  await bot.stop();
}, 30_000);

test("a draft refused for its topic alone shows typing for the rest of the turn, with no new draft", async () => {
  createEva(writesThenWaits);
  telegram.failNext("sendMessageDraft", 400, "Bad Request: message thread not found", 100);
  const bot = createBot();
  telegram.sendText(owner, "Tell me");
  await settle(bot, () => telegram.callsTo("sendChatAction").length > 0);
  // A new draft for the same turn would be refused again, once each second.
  await settle(bot, () => false, 2_500).catch(() => undefined);
  expect(telegram.drafts()).toHaveLength(1);
  release();
  await settle(bot, () => answers().includes("The whole answer."));
  await bot.stop();
}, 30_000);

test("a message that waits behind a running turn gets the received sign; one to an idle chat does not", async () => {
  createEva(writesThenWaits);
  const bot = createBot();
  telegram.sendText(owner, "First");
  await settle(bot, () => telegram.drafts().length > 0);
  expect(telegram.callsTo("setMessageReaction")).toEqual([]);
  telegram.sendText(owner, "And this too");
  await settle(bot, () => telegram.callsTo("setMessageReaction").length > 0);
  const reaction = telegram.callsTo("setMessageReaction")[0];
  expect(reaction?.params["reaction"]).toEqual([{ type: "emoji", emoji: "👀" }]);
  expect(reaction?.result).toBe(true);
  release();
  await settle(bot, () => answers().includes("The whole answer."));
  await bot.stop();
}, 30_000);

test("a refused reaction turns the sign off, and the message still goes", async () => {
  createEva(writesThenWaits);
  telegram.failNext("setMessageReaction", 400, "Bad Request: REACTION_INVALID", 5);
  const bot = createBot();
  telegram.sendText(owner, "First");
  await settle(bot, () => telegram.drafts().length > 0);
  telegram.sendText(owner, "Second");
  await settle(bot, () => telegram.callsTo("setMessageReaction").length > 0);
  await Bun.sleep(100);
  telegram.sendText(owner, "Third");
  await settle(bot, () => eva.sessions.waitingMessages(eva.sessions.list()[0]?.id ?? "") === 2);
  expect(telegram.callsTo("setMessageReaction")).toHaveLength(1);
  release();
  await settle(bot, () => engine.requests.length === 2);
  expect(engine.requests[1]?.prompt).toContain("Third");
  await bot.stop();
}, 30_000);

test("a turn from the web shows its preview in the chat's topic too", async () => {
  createEva(writesThenWaits);
  const bot = createBot();
  telegram.sendText(owner, "First");
  await settle(bot, () => telegram.drafts().length > 0);
  release();
  await settle(bot, () => answers().includes("The whole answer."));
  const before = telegram.drafts().length;
  const sessionId = eva.sessions.list()[0]?.id ?? "";
  void eva.sessions.send(sessionId, "From the web", "api");
  await settle(bot, () =>
    draftTexts()
      .slice(before)
      .some((text) => text.includes("Partial answer")),
  );
  release();
  await settle(bot, () => answers().filter((text) => text === "The whole answer.").length === 2);
  await bot.stop();
}, 30_000);
