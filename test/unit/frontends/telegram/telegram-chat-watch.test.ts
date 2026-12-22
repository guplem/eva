/** What Telegram says about the paired chat: a new id after a move to a supergroup, and a block. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { HttpTelegramApi, TelegramError, type TelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramBot, type TelegramBotOptions } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { loadBotState, saveBotState } from "../../../../src/frontends/telegram/telegram-state.ts";
import { watchedApi } from "../../../../src/frontends/telegram/telegram-chat-watch.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";

const owner = 4242;
const group = -100;
const supergroup = -1001234;
let home: string;
let statePath: string;
let telegram: FakeTelegram;
let eva: Eva;
let paired: { chatId: number; userId: number | null }[];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-tg-watch-"));
  statePath = join(home, "state", "telegram.json");
  telegram = new FakeTelegram();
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
    statePath,
    allowedChatId: group,
    allowedUserId: owner,
    pairingCode: "",
    onPaired: (chatId, userId) => paired.push({ chatId, userId }),
    pollTimeoutSeconds: 0,
    // These tests check the classic messages; telegram-rich.test.ts checks the rich ones.
    classicMessages: () => true,
    sleep: () => Promise.resolve(),
    ...extra,
  });
}

function sentTo(chatId: number): string[] {
  return telegram
    .callsTo("sendMessage")
    .filter((call) => call.params["chat_id"] === chatId)
    .map((call) => String(call.params["text"]));
}

describe("a group that becomes a supergroup", () => {
  test("the service message in the old group moves the pairing and the topics to the new id", async () => {
    saveBotState(statePath, {
      offset: 0,
      topics: { [`${String(group)}:main`]: { sessionId: "s1", openedByEva: false, renamed: false } },
      scheduleTopics: {},
    });
    const bot = createBot();
    telegram.sendMessageWith(group, { migrate_to_chat_id: supergroup });
    await bot.pollOnce();
    expect(paired).toEqual([{ chatId: supergroup, userId: owner }]);
    expect(Object.keys(loadBotState(statePath).topics)).toEqual([`${String(supergroup)}:main`]);
    telegram.sendText(supergroup, "/help", undefined, owner);
    await bot.pollOnce();
    expect(sentTo(supergroup)[0]).toContain("/new");
  });

  test("the service message in the new supergroup moves the pairing too", async () => {
    const bot = createBot();
    telegram.sendMessageWith(supergroup, { migrate_from_chat_id: group });
    await bot.pollOnce();
    expect(paired).toEqual([{ chatId: supergroup, userId: owner }]);
  });

  test("a move of another chat changes nothing", async () => {
    const bot = createBot();
    telegram.sendMessageWith(-555, { migrate_to_chat_id: -1005 });
    await bot.pollOnce();
    expect(paired).toEqual([]);
    expect(telegram.callsTo("sendMessage")).toEqual([]);
  });

  test("a send to the old id that fails with the new id moves the pairing", async () => {
    const http = new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl });
    const api: TelegramApi = {
      call: <Result>(method: string, params: Readonly<Record<string, unknown>> = {}): Promise<Result> =>
        method === "sendMessage" && params["chat_id"] === group
          ? Promise.reject(
              new TelegramError(
                "sendMessage",
                400,
                "Bad Request: group chat was upgraded to a supergroup chat",
                null,
                supergroup,
              ),
            )
          : http.call<Result>(method, params),
      upload: (method, params, file) => http.upload(method, params, file),
      download: (filePath) => http.download(filePath),
    };
    createBot({ api });
    eva.problems.report("vault_sync", { level: "error", message: "The vault sync failed.", resolvedMessage: "Fixed." });
    await Bun.sleep(50);
    expect(paired).toEqual([{ chatId: supergroup, userId: owner }]);
  });

  test("the HTTP API reads the new id from the error of Telegram", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        Response.json(
          { ok: false, error_code: 400, description: "Bad Request", parameters: { migrate_to_chat_id: supergroup } },
          { status: 400 },
        ),
    });
    try {
      const api = new HttpTelegramApi({ token: "1:t", baseUrl: `http://127.0.0.1:${String(server.port)}` });
      const error: unknown = await api.call("sendMessage", { chat_id: group }).catch((caught: unknown) => caught);
      expect(error instanceof TelegramError ? error.migrateToChatId : null).toBe(supergroup);
    } finally {
      void server.stop(true);
    }
  });
});

describe("a bot that the person blocked", () => {
  test("a 403 on a send to the paired chat is a problem, and the next good send clears it", async () => {
    const bot = createBot({ allowedChatId: owner });
    telegram.failNext("sendMessage", 403, "Forbidden: bot was blocked by the user");
    telegram.sendText(owner, "/help");
    await bot.pollOnce();
    expect(eva.status().problems).toEqual([
      "Telegram does not let Eva write to your chat (Forbidden: bot was blocked by the user). If you blocked the bot, open its chat in Telegram and unblock it. If you removed it from your group, add it again.",
    ]);
    telegram.sendText(owner, "/help");
    await bot.pollOnce();
    expect(eva.status().problems).toEqual([]);
  });

  test("a 403 from another chat is no problem of the person", async () => {
    const bot = createBot({ allowedChatId: owner });
    telegram.failNext("sendMessage", 403, "Forbidden: bot was blocked by the user");
    telegram.sendText(999, "hello");
    await bot.pollOnce();
    expect(eva.status().problems).toEqual([]);
  });
});

describe("the watched API", () => {
  test("an upload and a download pass through, and an upload to a blocked chat reports it", async () => {
    const reports: (string | null)[] = [];
    const inner: TelegramApi = {
      call: <Result>(): Promise<Result> => Promise.resolve(true as Result),
      upload: <Result>(_method: string, params: Readonly<Record<string, string | number>>): Promise<Result> =>
        params["chat_id"] === 1
          ? Promise.resolve({ message_id: 5 } as Result)
          : Promise.reject(new TelegramError("sendDocument", 403, "Forbidden: bot was blocked by the user")),
      download: () => Promise.resolve(new Uint8Array([7])),
    };
    const api = watchedApi(inner, {
      moved: () => undefined,
      reachable: (_chatId, problem) => reports.push(problem?.level ?? null),
    });
    const file = { field: "document", name: "a.txt", bytes: new Uint8Array([1]) };
    expect(await api.upload("sendDocument", { chat_id: 1 }, file)).toEqual({ message_id: 5 });
    expect(await api.upload("sendDocument", { chat_id: 2 }, file).catch(() => "refused")).toBe("refused");
    expect(await api.download("a.bin")).toEqual(new Uint8Array([7]));
    expect(reports).toEqual([null, "error"]);
  });
});
