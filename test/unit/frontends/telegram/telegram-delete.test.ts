import { describe, expect, test } from "bun:test";
import {
  createBot,
  engine,
  eva,
  markupOf,
  owner,
  settle,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

describe("/delete", () => {
  test("the Delete button names its chat, so an old button never deletes the chat that came after it", async () => {
    const bot = createBot();
    telegram.sendText(owner, "first chat");
    await settle(bot, () => engine.requests.length === 1);
    await eva.idle();
    const first = eva.sessions.list()[0]!.id;
    telegram.sendText(owner, "/delete");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Delete this chat")));
    expect(markupOf("Delete this chat")).toContain(`d:${first}`);
    expect(markupOf("Delete this chat")).toContain(`"d:${first}","style":"danger"`);
    // The person does not tap. Later, /new in a chat with no topics gives the main chat a new chat.
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 2);
    const current = eva.sessions.list().find((session) => session.id !== first)!.id;

    telegram.pressButton(owner, `d:${first}`);
    await settle(bot, () => telegram.sentTexts().includes("This button belongs to an earlier chat."));
    expect(eva.sessions.list().map((session) => session.id)).toContain(current);
  });

  test("a button of the old form deletes nothing and asks for a new /delete", async () => {
    const bot = createBot();
    telegram.sendText(owner, "hello");
    await settle(bot, () => engine.requests.length === 1);
    await eva.idle();
    telegram.pressButton(owner, "d:main");
    telegram.pressButton(owner, "d:500", 500);
    await settle(bot, () => telegram.sentTexts().filter((text) => text.includes("too old")).length === 2);
    expect(telegram.sentTexts()).toContain("This button is too old. Send /delete again.");
    expect(eva.sessions.list()).toHaveLength(1);
    expect(telegram.callsTo("deleteForumTopic")).toEqual([]);
  });

  test("/delete in a main chat with no chat says so at once, with no question", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/delete");
    await settle(bot, () => telegram.sentTexts().length === 1);
    expect(telegram.sentTexts()).toEqual(["There is no chat here to delete."]);
    expect(markupOf("There is no chat")).toBe("null");
  });

  test("the Delete button of a topic deletes the topic's chat and the topic", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/new");
    await settle(bot, () => eva.sessions.list().length === 1);
    const chat = eva.sessions.list()[0]!.id;
    telegram.sendText(owner, "/delete", 500);
    await settle(bot, () => markupOf("Delete this chat").includes(`d:${chat}`));
    // The question names the engine's own copy in plain words.
    expect(telegram.sentTexts().at(-1)).not.toContain("engine keeps");
    telegram.pressButton(owner, `d:${chat}`, 500);
    await settle(bot, () => telegram.callsTo("deleteForumTopic").length === 1);
    expect(eva.sessions.list()).toEqual([]);
  });
});
