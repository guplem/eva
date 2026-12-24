/** The bot follows a save of its token on the web page, with no restart of Eva. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import {
  createHomeFolders,
  defaultConfig,
  homePaths,
  saveConfig,
  type HomePaths,
} from "../../../../src/core/settings/home.ts";
import { loadSettings } from "../../../../src/core/settings/settings.ts";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { HubTelegram, startTelegram } from "../../../../src/frontends/telegram/telegram-start.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";

let root: string;
let paths: HomePaths;
let telegram: FakeTelegram;
let eva: Eva;
let hub: HubTelegram;
let logs: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-tg-live-token-"));
  paths = homePaths(join(root, "home"));
  createHomeFolders(paths);
  telegram = new FakeTelegram();
  logs = [];
});
afterEach(async () => {
  await hub.stop();
  await eva.idle();
  eva.stop();
  telegram.stop();
  rmSync(root, { recursive: true, force: true });
});

function startHub(): void {
  eva = new Eva({
    paths,
    config: loadSettings(paths).config,
    secrets: {},
    engines: [],
    runner: systemProcessRunner,
    processEnvironment: {},
    now: () => new Date("2026-10-18T10:00:00Z"),
    basePrompt: "Base.",
  });
  hub = new HubTelegram(eva, () =>
    startTelegram({
      paths,
      eva,
      writeLine: () => undefined,
      logger: { log: (_level, message) => logs.push(message) },
      api: (token) => new HttpTelegramApi({ token, baseUrl: telegram.baseUrl }),
    }),
  );
}

async function waitFor(until: () => boolean): Promise<void> {
  for (let round = 0; round < 400 && !until(); round += 1) await Bun.sleep(5);
}

test("a saved token starts the bot at once, and the card shows the pairing code with no restart", async () => {
  startHub();
  await Bun.sleep(0);
  expect(await eva.settings.saveSecret("telegramBotToken", telegram.token)).toEqual({
    saved: true,
    restartNeeded: false,
  });
  const code = (await eva.setup.state()).telegram.pairingCode;
  expect(code).toMatch(/^EVA-[0-9A-F]{8}$/);
  telegram.sendText(4242, code ?? "");
  await waitFor(() => logs.includes("Telegram paired."));
  expect(loadSettings(paths).config.telegram.allowedChatId).toBe(4242);
});

test("a removed token stops the bot and forgets the chat, so a new token gives a new pairing code", async () => {
  saveConfig(paths, {
    ...defaultConfig,
    telegram: { allowedChatId: 4242, allowedUserId: 4242, setupDismissed: false, classicMessages: false },
  });
  startHub();
  await eva.settings.saveSecret("telegramBotToken", telegram.token);
  await waitFor(() => telegram.callsTo("getUpdates").length > 0);
  expect((await eva.setup.state()).telegram).toEqual({ paired: true, pairingCode: null });
  expect(await eva.settings.saveSecret("telegramBotToken", null)).toEqual({ saved: true, restartNeeded: false });
  expect(loadSettings(paths).config.telegram).toMatchObject({ allowedChatId: null, allowedUserId: null });
  const polls = telegram.callsTo("getUpdates").length;
  await Bun.sleep(50);
  expect(telegram.callsTo("getUpdates")).toHaveLength(polls);
  await eva.settings.saveSecret("telegramBotToken", telegram.token);
  expect((await eva.setup.state()).telegram.pairingCode).toBe(readFileSync(paths.telegramPairingCode, "utf-8"));
});

test("a changed token restarts the bot, which makes a new pairing code", async () => {
  startHub();
  await eva.settings.saveSecret("telegramBotToken", telegram.token);
  const first = readFileSync(paths.telegramPairingCode, "utf-8");
  await eva.settings.saveSecret("telegramBotToken", `${telegram.token}-new`);
  expect(readFileSync(paths.telegramPairingCode, "utf-8")).not.toBe(first);
  expect(existsSync(paths.telegramPairingCode)).toBe(true);
});

test("another secret still asks for a restart", async () => {
  startHub();
  expect(await eva.settings.saveSecret("claudeProviderKey", "sk-test-provider-key")).toEqual({
    saved: true,
    restartNeeded: true,
  });
});

test("a stopped bot that still sets itself up leaves the state file to the next bot", async () => {
  startHub();
  telegram.delaysMs.set("setMySettings", 300);
  await eva.settings.saveSecret("telegramBotToken", telegram.token);
  await waitFor(() => telegram.callsTo("setMySettings").length > 0);
  await eva.settings.saveSecret("telegramBotToken", null);
  const atStop = readFileSync(paths.telegramState, "utf-8");
  // The menu is the last step of the setup, so every write of the setup comes before it.
  await waitFor(() => telegram.callsTo("setMyCommands").length > 0);
  expect(telegram.callsTo("setMyCommands")).not.toHaveLength(0);
  expect(readFileSync(paths.telegramState, "utf-8")).toBe(atStop);
});
