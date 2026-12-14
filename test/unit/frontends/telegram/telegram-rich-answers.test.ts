/** A turn's answer reaches Telegram as a rich message, and notices stay classic (#1383). */
import { describe, expect, test } from "bun:test";
import { FakeEngine } from "../../../support/fake-engine.ts";
import {
  createBot,
  owner,
  settle,
  startEva,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

const table = ["## Week", "", "| Day | Task |", "|-----|------|", "| Mon | Gym $5 |"].join("\n");

describe("an answer of Eva", () => {
  test("goes as one rich message with its Markdown, and a price stays plain", async () => {
    startEva((request) => FakeEngine.answer(request, table));
    const bot = createBot(owner, { classicMessages: () => false });
    telegram.sendText(owner, "Plan my week");
    await settle(bot, () => telegram.sentRichMarkdown().length > 0);
    expect(telegram.sentRichMarkdown()).toEqual([table.replace("$5", "\\$5")]);
    expect(telegram.sentTexts().join("\n")).not.toContain("| Day |");
  });

  test("goes as classic HTML when the setting asks for it", async () => {
    let classic = false;
    startEva((request) => FakeEngine.answer(request, table));
    const bot = createBot(owner, { classicMessages: () => classic });
    classic = true;
    telegram.sendText(owner, "Plan my week");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Mon")));
    expect(telegram.callsTo("sendRichMessage")).toEqual([]);
  });
});
