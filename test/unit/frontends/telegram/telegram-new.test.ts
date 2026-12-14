import { describe, expect, test } from "bun:test";
import { FakeEngine } from "../../../support/fake-engine.ts";
import {
  createBot,
  engine,
  eva,
  owner,
  settle,
  startEva,
  telegram,
  untilStopped,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

describe("/new", () => {
  test("without topics, a busy main chat only says that Eva still works", async () => {
    startEva(untilStopped);
    const bot = createBot();
    telegram.sendText(owner, "work long");
    await settle(bot, () => engine.requests.length === 1);
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    telegram.sendText(owner, "/new");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("still working")));
    expect(telegram.sentTexts().filter((text) => text.includes("continues here"))).toEqual([]);
    expect(eva.sessions.list()).toHaveLength(1);
  });

  test("/new in a topic tells that topic where the new chat is", async () => {
    const group = -1001234;
    const bot = createBot(group);
    telegram.sendText(group, "/new", 700);
    await settle(bot, () => eva.sessions.list().length === 1);
    await settle(bot, () => telegram.callsTo("sendMessage").some((call) => call.params["message_thread_id"] === 700));
    const line = telegram.callsTo("sendMessage").find((call) => call.params["message_thread_id"] === 700);
    expect(String(line?.params["text"])).toBe("The new chat is in the topic “New chat” (https://t.me/c/1234/500).");
  });

  test("/new in the main chat leaves a line with the topic's link there too", async () => {
    const group = -1001234;
    const bot = createBot(group);
    telegram.sendText(group, "/new");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("The new chat is in")));
    const line = telegram.callsTo("sendMessage").find((call) => String(call.params["text"]).startsWith("The new chat"));
    expect(line?.params["message_thread_id"]).toBeUndefined();
    expect(String(line?.params["text"])).toBe("The new chat is in the topic “New chat” (https://t.me/c/1234/500).");
  });

  test("New chat on the help buttons answers the tap with a short sign", async () => {
    const bot = createBot();
    telegram.pressButton(owner, "h:new");
    await settle(bot, () => telegram.callsTo("answerCallbackQuery").length > 0);
    expect(telegram.callsTo("answerCallbackQuery")[0]?.params["text"]).toBe("Opening a new chat.");
  });

  test("a group where the bot may not open topics keeps its main chat, and says how to fix it", async () => {
    const group = -1001;
    const bot = createBot(group);
    telegram.sendText(group, "remember this");
    await settle(bot, () => engine.requests.length === 1);
    await eva.idle();
    const before = eva.sessions.list()[0]!.id;
    telegram.failNext("createForumTopic", 400, "Bad Request: not enough rights to create a topic");
    telegram.sendText(group, "/new");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("admin")));
    expect(telegram.sentTexts().at(-1)).toBe(
      "Eva cannot open a topic here. Make the bot an admin of the group, with the right to manage topics.",
    );
    expect(eva.sessions.list().map((session) => session.id)).toEqual([before]);
    telegram.sendText(group, "and on");
    await settle(bot, () => engine.requests.length === 2);
    expect(eva.sessions.list().map((session) => session.id)).toEqual([before]);
  });

  test("an unknown refusal in a group keeps the main chat and its history", async () => {
    const group = -1001;
    const bot = createBot(group);
    telegram.sendText(group, "remember this");
    await settle(bot, () => engine.requests.length === 1);
    await eva.idle();
    telegram.failNext("createForumTopic", 400, "Bad Request: TOPIC_NAME_INVALID");
    telegram.sendText(group, "/new");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Telegram did not open the topic")));
    expect(telegram.sentTexts().filter((text) => text.includes("set aside"))).toEqual([]);
    expect(eva.sessions.list()).toHaveLength(1);
  });

  test("/new with words sends them as the first message once the model is picked", async () => {
    startEva((request) => FakeEngine.answer(request, "hi there"));
    const bot = createBot();
    telegram.sendText(owner, "/new plan the trip\nto Rome");
    await settle(bot, () => eva.sessions.list().length === 1);
    const session = eva.sessions.list()[0]!;
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Which model")));
    expect(telegram.sentTexts().at(-1)).toBe("Which model for this chat? Your message goes once you pick one.");
    expect(engine.requests).toEqual([]);
    telegram.pressButton(owner, `m:${session.id}:haiku`, 500);
    await settle(bot, () => engine.requests.length === 1);
    expect(engine.requests[0]?.prompt).toContain("plan the trip\nto Rome");
    expect(eva.sessions.get(session.id).modelAlias).toBe("haiku");
  });

  test("a message before the pick still comes after the words of /new", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new first words");
    await settle(bot, () => eva.sessions.list().length === 1);
    telegram.sendText(owner, "second words", 500);
    await settle(bot, () => engine.requests.length >= 1);
    await eva.idle();
    const prompts = engine.requests.map((request) => request.prompt).join("\n");
    expect(prompts.indexOf("first words")).toBeGreaterThan(-1);
    expect(prompts.indexOf("first words")).toBeLessThan(prompts.indexOf("second words"));
  });
});
