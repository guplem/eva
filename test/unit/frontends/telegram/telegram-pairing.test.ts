/** The pairing as a person on a phone does it, and what the bot says to anyone else. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramBot, type TelegramBotOptions } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { holdsPairingCode } from "../../../../src/frontends/telegram/telegram-pairing.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";

const owner = 4242;
const code = "EVA-1A2B3C4D";
let home: string;
let telegram: FakeTelegram;
let eva: Eva;
let clock: Date;
let paired: number[];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-tg-pairing-"));
  telegram = new FakeTelegram();
  clock = new Date("2026-10-14T10:30:00Z");
  paired = [];
  eva = new Eva({
    paths: homePaths(home),
    config: { ...defaultConfig, vaultPath: null, timeZone: "UTC" },
    secrets: {},
    engines: [new FakeEngine()],
    runner: systemProcessRunner,
    processEnvironment: {},
    now: () => new Date("2026-10-14T10:30:00Z"),
    basePrompt: "Base.",
    gatherMs: 5,
  });
});
afterEach(async () => {
  await eva.idle();
  eva.stop();
  telegram.stop();
  rmSync(home, { recursive: true, force: true });
});

function createBot(extra: Partial<TelegramBotOptions> = {}): TelegramBot {
  return new TelegramBot({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    eva,
    statePath: join(home, "state", "telegram.json"),
    allowedChatId: null,
    allowedUserId: null,
    pairingCode: code,
    onPaired: (chatId) => paired.push(chatId),
    pollTimeoutSeconds: 0,
    // These tests check the classic messages; telegram-rich.test.ts checks the rich ones.
    classicMessages: () => true,
    sleep: () => Promise.resolve(),
    clock: { now: () => clock },
    ...extra,
  });
}

describe("the pairing code", () => {
  test.each([
    ["the code as shown", code],
    ["lower case, as a phone keyboard may type it", "eva-1a2b3c4d"],
    ["spaces around it", "  EVA-1A2B3C4D \n"],
    ["after /start, as a t.me link with ?start=<code> sends it", "/start EVA-1A2B3C4D"],
    ["after /start with the bot's name", "/start@eva_test_bot eva-1a2b3c4d"],
  ])("pairs when sent as %s", async (_name, text) => {
    const bot = createBot();
    telegram.sendText(owner, text);
    await bot.pollOnce();
    expect(paired).toEqual([owner]);
  });

  test("a text that only holds the code among other words does not pair", () => {
    expect(holdsPairingCode(`my code is ${code}`, code)).toBe(false);
    expect(holdsPairingCode("/start", code)).toBe(false);
    expect(holdsPairingCode("anything", "")).toBe(false);
  });

  test("the first message after pairing says what to do next", async () => {
    const bot = createBot();
    telegram.sendText(owner, code);
    await bot.pollOnce();
    expect(telegram.sentTexts()).toEqual([
      [
        "Paired. This chat now talks to Eva.",
        "Write to her as you would write to a person.",
        "Send /new to start a new chat, and /help to see all the commands.",
        "Send /link to open Eva's page on any device.",
      ].join("\n"),
    ]);
  });

  test("a problem that started before the pairing reaches the chat once it is paired", async () => {
    const bot = createBot();
    eva.problems.report("vault_sync", { level: "error", message: "The vault sync failed.", resolvedMessage: "Fixed." });
    eva.problems.report("other", { level: "warn", message: "A hidden one.", resolvedMessage: "Fixed." });
    eva.problems.hide("other");
    telegram.sendText(owner, code);
    await bot.pollOnce();
    expect(telegram.sentTexts().slice(1)).toEqual(["Problem: The vault sync failed."]);
  });
});

describe("a chat that guesses", () => {
  test("a stranger's reply names no chat id and no terminal command", async () => {
    const bot = createBot();
    telegram.sendText(999, "hello");
    await bot.pollOnce();
    const reply = telegram.sentTexts()[0] ?? "";
    expect(reply).toContain("Settings, Connections");
    expect(reply).not.toContain("999");
    expect(reply).not.toContain("eva status");
  });

  test("a bare /start from the bot's Start button is no wrong guess", async () => {
    const bot = createBot();
    for (let tap = 0; tap < 6; tap += 1) telegram.sendText(owner, "/start");
    await bot.pollOnce();
    telegram.sendText(owner, code);
    await bot.pollOnce();
    expect(paired).toEqual([owner]);
  });

  test("after 5 wrong codes the chat hears nothing for 15 minutes, and even the right code waits", async () => {
    const bot = createBot();
    for (let guess = 0; guess < 8; guess += 1) telegram.sendText(999, `EVA-${String(guess).padStart(8, "0")}`);
    await bot.pollOnce();
    expect(telegram.sentTexts()).toHaveLength(5);
    expect(telegram.sentTexts()[4]).toBe("That code is wrong again. This chat can try again in 15 minutes.");
    telegram.sendText(999, code);
    await bot.pollOnce();
    expect(paired).toEqual([]);
    expect(telegram.sentTexts()).toHaveLength(5);
    // Another chat is not locked.
    telegram.sendText(owner, "hello");
    await bot.pollOnce();
    expect(telegram.sentTexts()).toHaveLength(6);
    clock = new Date(clock.getTime() + 15 * 60_000 + 1);
    telegram.sendText(999, code);
    await bot.pollOnce();
    expect(paired).toEqual([999]);
  });
});

describe("after the pairing", () => {
  test("another chat hears that the bot is private, once a day, with no chat id", async () => {
    const bot = createBot({ allowedChatId: owner });
    telegram.sendText(999, "hello");
    telegram.sendText(999, "hello again");
    await bot.pollOnce();
    expect(telegram.sentTexts()).toEqual(["This bot is private."]);
    clock = new Date(clock.getTime() + 24 * 60 * 60_000);
    telegram.sendText(999, "a day later");
    await bot.pollOnce();
    expect(telegram.sentTexts()).toHaveLength(2);
  });

  test("another member of the paired group gets one short line in the topic where they wrote", async () => {
    const group = -1001;
    const bot = createBot({ allowedChatId: group, allowedUserId: owner });
    telegram.sendText(group, "hello eva", 700, 777);
    telegram.sendText(group, "hello again", 700, 777);
    await bot.pollOnce();
    const replies = telegram.callsTo("sendMessage").map((call) => call.params);
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      chat_id: group,
      message_thread_id: 700,
      text: "Only the person who paired Eva can use her here.",
    });
  });
});
