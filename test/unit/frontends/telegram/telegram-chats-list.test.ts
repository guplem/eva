import { describe, expect, test } from "bun:test";
import {
  createBot,
  engine,
  eva,
  markupOf,
  owner,
  settle,
  startEva,
  telegram,
  untilStopped,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

describe("/chats", () => {
  test("a list cut at 10 chats says how many more exist, and how to search", async () => {
    for (let index = 0; index < 15; index += 1) eva.createAssistantSession({ source: "web" });
    const bot = createBot();
    telegram.sendText(owner, "/chats");
    await settle(bot, () => telegram.sentTexts().length > 0);
    expect(telegram.sentTexts()[0]).toBe(
      "Pick a chat to continue it here:\n…and 5 more. Add words to search, such as /chats gym.",
    );
  });

  test("words after /chats search the titles", async () => {
    eva.createAssistantSession({ source: "web", title: "Gym plan" });
    eva.createAssistantSession({ source: "web", title: "Trip to Rome" });
    eva.createAssistantSession({ source: "web", title: "Gym shoes" });
    const bot = createBot();
    telegram.sendText(owner, "/chats GYM");
    await settle(bot, () => telegram.sentTexts().length > 0);
    const markup = markupOf("Pick a chat");
    expect(markup).toContain("Gym plan");
    expect(markup).toContain("Gym shoes");
    expect(markup).not.toContain("Trip to Rome");
    expect(telegram.sentTexts()[0]).toBe("Pick a chat to continue it here:");

    telegram.sendText(owner, "/chats gym rome");
    await settle(bot, () => telegram.sentTexts().length > 1);
    expect(telegram.sentTexts()[1]).toBe("No chat matches “gym rome”.");
  });

  test("a chat that works is marked in the list", async () => {
    startEva(untilStopped);
    const working = eva.createAssistantSession({ source: "web", title: "Long work" });
    eva.createAssistantSession({ source: "web", title: "Quiet" });
    void eva.sessions.send(working.id, "work long");
    const bot = createBot();
    await settle(bot, () => engine.requests.length === 1);
    telegram.sendText(owner, "/chats");
    await settle(bot, () => telegram.sentTexts().length > 0);
    expect(markupOf("Pick a chat")).toContain('"text":"Long work (working)"');
    expect(markupOf("Pick a chat")).toContain('"text":"Quiet"');
  });

  test("a group where the bot may not open topics keeps its main chat when a chat is picked", async () => {
    const group = -1001;
    const web = eva.createAssistantSession({ source: "web", title: "From the web" });
    const bot = createBot(group, { allowedUserId: group });
    telegram.failNext("createForumTopic", 400, "Bad Request: not enough rights to create a topic");
    telegram.pressButton(group, `o:${web.id}`);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("admin")));
    telegram.sendText(group, "hello");
    await settle(bot, () => engine.requests.length === 1);
    // The main chat got a new chat of its own, not the web chat.
    expect(eva.sessions.get(web.id).turns).toEqual([]);
  });
});
