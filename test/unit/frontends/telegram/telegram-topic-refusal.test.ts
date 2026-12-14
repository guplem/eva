/** A private chat has no unknown refusal of a topic: any refusal there means it has no topics. */
import { describe, expect, test } from "bun:test";
import { TelegramError } from "../../../../src/frontends/telegram/telegram-api.ts";
import { topicRefusalOf } from "../../../../src/frontends/telegram/telegram-texts.ts";
import {
  createBot,
  eva,
  owner,
  settle,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

describe("topicRefusalOf", () => {
  const refusal = (code: number, description: string): TelegramError =>
    new TelegramError("createForumTopic", code, description);

  test("in a private chat, any 400 or a missing right means no topics", () => {
    expect(topicRefusalOf(refusal(400, "Bad Request: some new wording"), owner)).toBe("no_topics");
    expect(topicRefusalOf(refusal(400, "Bad Request: not enough rights to create a topic"), owner)).toBe("no_topics");
    expect(topicRefusalOf(refusal(403, "Forbidden: not enough rights"), owner)).toBe("no_topics");
  });

  test("in a private chat, a network error or an outage stays a failure", () => {
    expect(topicRefusalOf(refusal(0, "TimeoutError"), owner)).toBe("failed");
    expect(topicRefusalOf(refusal(502, "Bad Gateway"), owner)).toBe("failed");
    expect(topicRefusalOf(new Error("boom"), owner)).toBe("failed");
  });

  test("in a group, the three-way split stays", () => {
    const group = -1001;
    expect(topicRefusalOf(refusal(400, "Bad Request: the chat is not a forum"), group)).toBe("no_topics");
    expect(topicRefusalOf(refusal(400, "Bad Request: not enough rights to create a topic"), group)).toBe("no_rights");
    expect(topicRefusalOf(refusal(400, "Bad Request: TOPIC_NAME_INVALID"), group)).toBe("failed");
  });
});

test("/new in a private chat with an unknown refusal continues in the main chat", async () => {
  const bot = createBot();
  telegram.failNext("createForumTopic", 400, "Bad Request: method is available only for forums");
  telegram.sendText(owner, "/new");
  await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Which model")));
  expect(telegram.sentTexts()[0]).toContain("Topics are not available in this chat");
  expect(eva.sessions.list()).toHaveLength(1);
});
