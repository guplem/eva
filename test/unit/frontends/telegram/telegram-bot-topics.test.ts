import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HttpTelegramApi, TelegramError, type TelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import {
  owner,
  sandbox,
  telegram,
  engine,
  eva,
  sleeps,
  logs,
  createEva,
  createBot,
  settle,
  useTelegramBot,
} from "./telegram-bot-support.ts";

let clock: Date;
// A chat name is one more model call after a turn, which a test that counts calls would see (#1288).
let chatNamesOn: boolean;
/** The answer to the explanation of an approval. Null fails the call. */
let explanation: FakeTurnScript | null;

beforeEach(() => {
  chatNamesOn = false;
  explanation = null;
  clock = new Date("2026-10-14T10:30:00Z");
});
useTelegramBot({ clock: () => clock, chatNamesOn: () => chatNamesOn, explanation: () => explanation });

describe("topics", () => {
  test("/new opens a topic and asks for the model first (lesson 41)", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => telegram.callsTo("sendMessage").some((call) => call.params["reply_markup"] !== undefined));
    const picker = telegram.callsTo("sendMessage").find((call) => call.params["reply_markup"] !== undefined);
    expect(picker?.params["message_thread_id"]).toBe(500);
    // The buttons name the tiers (#550), and the chat starts on the settings' model.
    expect(JSON.stringify(picker?.params["reply_markup"])).toContain('"text":"Smart"');
    expect(JSON.stringify(picker?.params["reply_markup"])).not.toContain("default");
    const session = eva.sessions.list()[0]!;
    expect(session.telegramTopicId).toBe(500);
    expect(session.modelAlias).toBe("opus");

    telegram.pressButton(owner, `m:${session.id}:haiku`, 500);
    await settle(bot, () => eva.sessions.get(session.id).modelAlias === "haiku");
    expect(telegram.callsTo("answerCallbackQuery")).toHaveLength(1);
    // A chat with no history loses nothing, so the first choice needs no notice (#545).
    expect(telegram.sentTexts().filter((text) => text.includes("next answer"))).toEqual([]);
  });

  test("a model button of a closed chat says why the model stays (#545)", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    const session = eva.sessions.list()[0]!;
    eva.sessions.close(session.id);

    telegram.pressButton(owner, `m:${session.id}:haiku`, 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("closed this chat")));
    expect(eva.sessions.get(session.id).modelAlias).toBe("opus");
  });

  test("a model button changes the model of a started chat, and says what the change costs (#545)", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    const session = eva.sessions.list()[0]!;
    telegram.sendText(owner, "hi", 500);
    await settle(bot, () => eva.sessions.get(session.id).turns.length === 1 && !eva.sessions.isBusy(session.id));

    telegram.pressButton(owner, `m:${session.id}:haiku`, 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("whole chat again")));
    expect(eva.sessions.get(session.id).modelAlias).toBe("haiku");
    const notice = telegram.callsTo("sendMessage").find((call) => String(call.params["text"]).includes("Fast"));
    expect(notice?.params["message_thread_id"]).toBe(500);

    // The same model changes nothing, so a second press says so and sends no cost notice.
    telegram.pressButton(owner, `m:${session.id}:haiku`, 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("already uses Fast")));
    expect(telegram.sentTexts().filter((text) => text.includes("whole chat again"))).toHaveLength(1);
  });

  test("a model button of an earlier chat changes nothing, so the phone never hears a wrong model (#545)", async () => {
    const bot = createBot();
    // With no topics, each /new sets the main chat's earlier chat aside, and its picker stays on screen.
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    const earlier = eva.sessions.list()[0]!;
    telegram.sendText(owner, "hi");
    await settle(bot, () => eva.sessions.get(earlier.id).turns.length === 1 && !eva.sessions.isBusy(earlier.id));
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 2);

    telegram.pressButton(owner, `m:${earlier.id}:haiku`);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("earlier chat")));
    expect(eva.sessions.get(earlier.id).modelAlias).toBe("opus");
  });

  test("a model button of a deleted chat says that the chat is gone (#545)", async () => {
    const bot = createBot();
    telegram.pressButton(owner, "m:no-such-chat:opus", 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("no longer exists")));
    expect(telegram.sentTexts().filter((text) => text.startsWith("The message failed"))).toEqual([]);
  });

  test("a model button says why it waits while a turn runs (#545)", async () => {
    let release = (): void => undefined;
    createEva(async function* (request) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      yield* FakeEngine.answer(request, "ok");
    });
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    const session = eva.sessions.list()[0]!;
    telegram.sendText(owner, "hi", 500);
    await settle(bot, () => eva.sessions.isBusy(session.id) && engine.requests.length === 1);

    telegram.pressButton(owner, `m:${session.id}:haiku`, 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("still working")));
    expect(eva.sessions.get(session.id).modelAlias).toBe("opus");
    release();
    await settle(bot, () => !eva.sessions.isBusy(session.id));
  });

  test("the first message renames a topic that Eva opened (lesson 125)", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    telegram.sendText(owner, "Plan the trip to Rome", 500);
    await settle(bot, () => telegram.callsTo("editForumTopic").length === 1);
    expect(telegram.callsTo("editForumTopic")[0]?.params).toMatchObject({
      message_thread_id: 500,
      name: "Plan the trip to Rome",
    });
  });

  test("a model's chat name renames only a topic that Eva opened (issue 50, lesson 125)", async () => {
    chatNamesOn = true;
    mkdirSync(join(sandbox.root, "vault", ".eva", "settings"), { recursive: true });
    writeFileSync(join(sandbox.root, "vault", ".eva", "settings", "chat-names.md"), "Lead with an emoji.\n");
    createEva((request, turnNumber) =>
      FakeEngine.answer(request, request.mode === "model-call" ? "🇮🇹 Rome trip" : `answer ${String(turnNumber)}`),
    );
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    telegram.sendText(owner, "Plan the trip to Rome", 500);
    await settle(bot, () => telegram.callsTo("editForumTopic").length === 2);
    expect(telegram.callsTo("editForumTopic").map((call) => call.params["name"])).toEqual([
      "Plan the trip to Rome",
      "🇮🇹 Rome trip",
    ]);

    // A topic that the person opened keeps the person's name; only the chat takes the model's.
    telegram.sendText(owner, "Plan the trip to Paris", 600);
    await settle(bot, () =>
      eva.sessions.list().some((session) => session.telegramTopicId === 600 && session.title === "🇮🇹 Rome trip"),
    );
    // The bot handles the rename event after the store changes. A person's rename in the same topic
    // comes after it, so once that one arrives, a wrong automatic rename would have arrived too.
    const topic600 = eva.sessions.list().find((session) => session.telegramTopicId === 600);
    eva.sessions.rename(topic600!.id, "Paris");
    await settle(bot, () => telegram.callsTo("editForumTopic").length === 3);
    expect(telegram.callsTo("editForumTopic").map((call) => call.params["name"])).toEqual([
      "Plan the trip to Rome",
      "🇮🇹 Rome trip",
      "Paris",
    ]);
  });

  test("/rename renames the chat and its topic, and the first message keeps that name (issue 46)", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    telegram.sendText(owner, "/rename Trip plans", 500);
    await settle(bot, () => telegram.callsTo("editForumTopic").length === 1);
    expect(telegram.callsTo("editForumTopic")[0]?.params).toMatchObject({ message_thread_id: 500, name: "Trip plans" });
    expect(eva.sessions.list()[0]?.title).toBe("Trip plans");

    telegram.sendText(owner, "Plan the trip to Rome", 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("answer")));
    expect(telegram.callsTo("editForumTopic")).toHaveLength(1);
    expect(eva.sessions.list()[0]?.title).toBe("Trip plans");
  });

  test("a rename from another front end renames the chat's topic too (issue 46)", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    eva.sessions.rename(eva.sessions.list()[0]!.id, "Trip plans");
    await settle(bot, () => telegram.callsTo("editForumTopic").length === 1);
    expect(telegram.callsTo("editForumTopic")[0]?.params).toMatchObject({ message_thread_id: 500, name: "Trip plans" });
  });

  test("a topic that Telegram refuses to rename says so in the chat, so the phone sees it", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    telegram.failNext("editForumTopic", 400, "Bad Request: not enough rights to manage topics");
    telegram.sendText(owner, "/rename Trip plans", 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("did not rename this topic")));
    const notice = telegram.callsTo("sendMessage").find((call) => String(call.params["text"]).includes("did not"));
    expect(notice?.params["message_thread_id"]).toBe(500);
    expect(String(notice?.params["text"])).toContain("not enough rights");
  });

  test("the same /rename again retries a refused topic, and a topic that has the name already is fine", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    telegram.failNext("editForumTopic", 400, "Bad Request: not enough rights to manage topics");
    telegram.sendText(owner, "/rename Trip plans", 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("did not rename this topic")));
    telegram.sendText(owner, "/rename Trip plans", 500);
    await settle(bot, () => telegram.callsTo("editForumTopic").length === 2);

    telegram.failNext("editForumTopic", 400, "Bad Request: TOPIC_NOT_MODIFIED");
    telegram.sendText(owner, "/rename Trip plans", 500);
    await settle(bot, () => telegram.sentTexts().filter((text) => text.includes("now called")).length === 3);
    await bot.pollOnce();
    expect(telegram.sentTexts().filter((text) => text.includes("did not rename this topic"))).toHaveLength(1);
    expect(logs.filter((entry) => entry.message === "A Telegram call failed.")).toHaveLength(1);
  });

  test("/rename with no title says how to use it, and with no chat says so", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/rename");
    await settle(bot, () => telegram.sentTexts().length === 1);
    expect(telegram.sentTexts()[0]).toContain("/rename <title>");
    telegram.sendText(owner, "/rename Trip plans");
    await settle(bot, () => telegram.sentTexts().length === 2);
    expect(telegram.sentTexts()[1]).toContain("no chat");
    expect(eva.sessions.list()).toEqual([]);
  });

  test("/rename in the main chat renames its chat, and no topic", async () => {
    const bot = createBot();
    telegram.sendText(owner, "hello");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("answer")));
    telegram.sendText(owner, "/rename Main notes");
    await settle(bot, () => eva.sessions.list()[0]?.title === "Main notes");
    await bot.pollOnce();
    expect(telegram.callsTo("editForumTopic")).toEqual([]);
  });

  test("when Telegram refuses a topic, the chat stays in the main chat (lesson 61)", async () => {
    const bot = createBot();
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    telegram.sendText(owner, "/new");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Topics are not available")));
    expect(eva.sessions.list()[0]?.telegramTopicId).toBeNull();
  });

  test("/new keeps the main chat when Telegram fails for a reason other than topics", async () => {
    const bot = createBot();
    telegram.sendText(owner, "hello");
    await settle(bot, () => telegram.sentTexts().includes("answer 1"));
    await eva.idle();
    const before = eva.sessions.list().map((session) => session.id);
    telegram.failNext("createForumTopic", 500, "Internal Server Error");
    telegram.sendText(owner, "/new");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Telegram did not open the topic")));
    expect(telegram.sentTexts().at(-1)).toEndWith("(500): Internal Server Error. Send /new again.");
    expect(eva.sessions.list().map((session) => session.id)).toEqual(before);
    telegram.sendText(owner, "still the main chat");
    await settle(bot, () => telegram.sentTexts().includes("answer 2"));
  });

  test("/new never opens a topic twice after a network error, since the first create may have worked", async () => {
    const http = new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl });
    let creates = 0;
    const slow: TelegramApi = {
      call: <Result>(method: string, params?: Readonly<Record<string, unknown>>): Promise<Result> => {
        if (method === "createForumTopic") {
          creates += 1;
          return Promise.reject(new TelegramError(method, 0, "The operation timed out."));
        }
        return http.call<Result>(method, params);
      },
      upload: (method, params, file) => http.upload(method, params, file),
      download: (filePath) => http.download(filePath),
    };
    const bot = createBot(owner, { api: slow });
    telegram.sendText(owner, "/new");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Telegram did not open the topic")));
    expect(creates).toBe(1);
    expect(telegram.sentTexts().at(-1)).toEndWith("The operation timed out. Send /new again.");
    expect(sleeps).toEqual([]);
    expect(eva.sessions.list()).toEqual([]);
  });

  test("/new from a topic tells that topic when Telegram fails", async () => {
    const bot = createBot();
    telegram.failNext("createForumTopic", 500, "Internal Server Error");
    telegram.sendText(owner, "/new", 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Telegram did not open the topic")));
    expect(telegram.callsTo("sendMessage").at(-1)?.params["message_thread_id"]).toBe(500);
  });

  test("/new retries a topic that Telegram rate-limits", async () => {
    const bot = createBot();
    telegram.failNext("createForumTopic", 429, "Too Many Requests: retry after 3", 1, 3);
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    expect(sleeps).toEqual([3_000]);
    expect(eva.sessions.list()[0]?.telegramTopicId).not.toBeNull();
  });

  test("/delete asks first, then deletes the topic and forgets its chat", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    const chat = eva.sessions.list()[0]!.id;
    telegram.sendText(owner, "/delete", 500);
    await settle(bot, () =>
      telegram
        .callsTo("sendMessage")
        .some((call) => JSON.stringify(call.params["reply_markup"] ?? "").includes(`d:${chat}`)),
    );
    telegram.pressButton(owner, `d:${chat}`, 500);
    await settle(bot, () => telegram.callsTo("deleteForumTopic").length === 1);
    // The chat is gone from every front end, not only from Telegram (#9).
    expect(eva.sessions.list()).toEqual([]);
    // The main chat has no chat of its own yet, so its delete has nothing to do.
    telegram.sendText(owner, "/delete");
    await settle(bot, () => telegram.sentTexts().includes("There is no chat here to delete."));
  });

  test("/delete of a chat that works deletes nothing", async () => {
    createEva(async function* (request) {
      await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve()));
      yield { kind: "turn_failed", reason: "The turn was stopped." };
    });
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    telegram.sendText(owner, "long work", 500);
    await settle(bot, () => engine.requests.length === 1);
    telegram.pressButton(owner, `d:${eva.sessions.list()[0]!.id}`, 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("still working")));
    expect(telegram.callsTo("deleteForumTopic")).toEqual([]);
    expect(eva.sessions.list()).toHaveLength(1);
    eva.sessions.stop(eva.sessions.list()[0]!.id);
  });

  test("a chat deleted in another front end loses its topic, and the main chat starts a new chat", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    telegram.sendText(owner, "hello from the main chat");
    await settle(bot, () => engine.requests.length === 1);
    await eva.idle();
    const topicChat = eva.sessions.list().find((session) => session.telegramTopicId === 500)!;
    const mainChat = eva.sessions.list().find((session) => session.telegramTopicId === null)!;

    eva.sessions.delete(topicChat.id);
    await settle(bot, () => telegram.callsTo("deleteForumTopic").length === 1);
    expect(telegram.callsTo("deleteForumTopic")[0]?.params["message_thread_id"]).toBe(500);

    eva.sessions.delete(mainChat.id);
    telegram.sendText(owner, "a new start");
    await settle(bot, () => engine.requests.length === 2);
    expect(eva.sessions.list().map((session) => session.id)).not.toContain(mainChat.id);
    expect(eva.sessions.list()).toHaveLength(1);
    expect(telegram.callsTo("deleteForumTopic")).toHaveLength(1);
  });

  test("a topic whose first branch goes moves to the fork that takes its place (issue 647)", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    telegram.sendText(owner, "hello in the topic", 500);
    await settle(bot, () => engine.requests.length === 1);
    await eva.idle();
    const topicChat = eva.sessions.list()[0]!;
    const fork = eva.sessions.fork(topicChat.id, topicChat.turns[0]!.lastMessageId!);

    eva.sessions.deleteBranch(topicChat.id);
    telegram.sendText(owner, "and on", 500);
    await settle(bot, () => engine.requests.length === 2);
    await eva.idle();
    expect(telegram.callsTo("deleteForumTopic")).toEqual([]);
    expect(eva.sessions.get(fork.id).turns.map((turn) => turn.userText)).toEqual(["hello in the topic", "and on"]);
  });
});
