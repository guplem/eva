import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createBot,
  engine,
  eva,
  home,
  owner,
  settle,
  startEva,
  telegram,
  untilStopped,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

describe("the vault structure news", () => {
  test("a reply to the news goes to the main chat with the person's words, and starts no upgrade", async () => {
    // A bot state from an older Eva, which kept the news message for its replies.
    mkdirSync(join(home, "state"), { recursive: true });
    writeFileSync(
      join(home, "state", "telegram.json"),
      JSON.stringify({ offset: 0, topics: {}, scheduleTopics: {}, vaultNewsMessageId: 77 }),
    );
    const bot = createBot();
    telegram.sendMessageWith(owner, {
      text: "not now, wait until Monday",
      reply_to_message: { message_id: 77, chat: { id: owner, type: "private" } },
    });
    await settle(bot, () => engine.requests.length > 0);
    expect(engine.requests[0]?.prompt).toContain("wait until Monday");
    expect(engine.requests[0]?.prompt).not.toContain("vault-upgrade");
    expect(telegram.callsTo("createForumTopic")).toEqual([]);
  });

  test("a second tap on Update the vault while the upgrade runs starts no second upgrade", async () => {
    startEva(untilStopped);
    const bot = createBot();
    telegram.pressButton(owner, "v:upgrade");
    telegram.pressButton(owner, "v:upgrade");
    await settle(bot, () => telegram.sentTexts().includes("The upgrade already runs."));
    expect(telegram.callsTo("createForumTopic")).toHaveLength(1);
    expect(eva.sessions.list()).toHaveLength(1);
  });

  test("a tap after the upgrade ended starts a new one", async () => {
    const bot = createBot();
    telegram.pressButton(owner, "v:upgrade");
    await settle(bot, () => engine.requests.length === 1);
    await eva.idle();
    telegram.pressButton(owner, "v:upgrade");
    await settle(bot, () => engine.requests.length === 2);
    expect(telegram.sentTexts()).not.toContain("The upgrade already runs.");
  });
});
