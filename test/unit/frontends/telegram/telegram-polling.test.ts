/** The poll loop with a real Telegram: a leftover webhook, a refused token, and a stop. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramBot, type TelegramBotOptions } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";

const owner = 4242;
const webhookConflict =
  "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first";
let home: string;
let telegram: FakeTelegram;
let eva: Eva;
let clock: Date;
let sleeps: number[];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-tg-polling-"));
  telegram = new FakeTelegram();
  clock = new Date("2026-10-14T10:30:00Z");
  sleeps = [];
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
    allowedChatId: owner,
    allowedUserId: null,
    pairingCode: "",
    onPaired: () => undefined,
    pollTimeoutSeconds: 0,
    // These tests check the classic messages; telegram-rich.test.ts checks the rich ones.
    classicMessages: () => true,
    clock: { now: () => clock },
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    ...extra,
  });
}

async function waitFor(until: () => boolean, limitMs = 5_000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline && !until()) await Bun.sleep(5);
}

describe("a webhook left on the bot", () => {
  test("the loop deletes any webhook before its first poll, and keeps the waiting updates", async () => {
    const bot = createBot();
    const running = bot.run();
    await waitFor(() => telegram.callsTo("getUpdates").length > 0);
    await bot.stop();
    await running;
    const methods = telegram.calls.map((call) => call.method);
    expect(methods.indexOf("deleteWebhook")).toBeGreaterThanOrEqual(0);
    expect(methods.indexOf("deleteWebhook")).toBeLessThan(methods.indexOf("getUpdates"));
    expect(telegram.callsTo("deleteWebhook")[0]?.params["drop_pending_updates"]).toBeUndefined();
  });

  test("a slow setup and a slow menu never hold the first poll", async () => {
    telegram.delaysMs.set("getMe", 3_000);
    telegram.delaysMs.set("setMyCommands", 3_000);
    const bot = createBot();
    const started = Date.now();
    const running = bot.run();
    await waitFor(() => telegram.callsTo("getUpdates").length > 0);
    expect(Date.now() - started).toBeLessThan(2_000);
    const methods = telegram.calls.map((call) => call.method);
    expect(methods.indexOf("deleteWebhook")).toBeLessThan(methods.indexOf("getUpdates"));
    await bot.stop();
    await running;
  });

  test("a 409 that names a webhook deletes it again and never counts as another poller", async () => {
    const bot = createBot();
    telegram.failNext("getUpdates", 409, webhookConflict, 3);
    for (let poll = 0; poll < 3; poll += 1) await bot.pollOnce();
    expect(telegram.callsTo("deleteWebhook")).toHaveLength(3);
    expect(bot.pollState().kind).not.toBe("conflict");
    expect(eva.status().problems).toEqual([]);
    await bot.pollOnce();
    expect(bot.pollState()).toEqual({ kind: "polling" });
  });
});

describe("a stop", () => {
  test("ends the batch: the updates after the one that runs wait for the next start", async () => {
    const bot = createBot();
    telegram.sendDelayMs = 200;
    for (const text of ["/help", "/help", "/help"]) telegram.sendText(owner, text);
    const running = bot.run();
    await waitFor(() => telegram.callsTo("sendMessage").length > 0);
    await bot.stop();
    await running;
    await Bun.sleep(300);
    expect(telegram.callsTo("sendMessage")).toHaveLength(1);
    // The confirm names the first update that no handler saw, so the next start gets the two others.
    expect(telegram.callsTo("getUpdates").at(-1)?.params).toEqual({ offset: 2, timeout: 0 });
  });

  test("stays short when a call hangs, and confirms the offset with one try", async () => {
    const bot = createBot();
    telegram.sendDelayMs = 20_000;
    telegram.sendText(owner, "/help");
    void bot.run();
    await waitFor(() => telegram.callsTo("sendMessage").length > 0);
    telegram.failNext("getUpdates", 502, "Bad Gateway", 3);
    const started = Date.now();
    await bot.stop();
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(telegram.callsTo("getUpdates").filter((call) => call.params["allowed_updates"] === undefined)).toHaveLength(
      1,
    );
  });

  test("a poll that answers after the stop handles nothing and reports nothing", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/help");
    await bot.stop();
    expect(await bot.pollOnce()).toBe(0);
    telegram.failNext("getUpdates", 401, "Unauthorized");
    await bot.pollOnce();
    expect(telegram.callsTo("sendMessage")).toHaveLength(0);
    expect(eva.status().problems).toEqual([]);
  });
});

describe("a token that Telegram refuses", () => {
  test("a 401 is a problem at once, which says what to do, and the loop waits 60 seconds", async () => {
    const bot = createBot();
    telegram.failNext("getUpdates", 401, "Unauthorized", 2);
    expect(await bot.pollOnce()).toBe(60_000);
    expect(eva.status().problems).toEqual([
      "Telegram refused the bot token. Paste a new one in Settings, Connections, Telegram.",
    ]);
    expect(await bot.pollOnce()).toBe(60_000);
    await bot.pollOnce();
    expect(eva.status().problems).toEqual([]);
  });

  test("a 404 is the same problem: Telegram knows no bot with this token", async () => {
    const bot = createBot();
    telegram.failNext("getUpdates", 404, "Not Found");
    expect(await bot.pollOnce()).toBe(60_000);
    expect(eva.status().problems[0]).toContain("Telegram refused the bot token.");
  });
});
