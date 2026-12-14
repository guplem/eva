/** Telegram refuses a message with no visible text, so the sender never sends one. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { toTelegramParts } from "../../../../src/frontends/telegram/telegram-format.ts";
import { TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";

let telegram: FakeTelegram;
let sender: TelegramSender;

beforeEach(() => {
  telegram = new FakeTelegram();
  sender = new TelegramSender({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    sleep: () => Promise.resolve(),
  });
});
afterEach(() => {
  telegram.stop();
});

test("an empty answer or an empty code block gives no part", () => {
  expect(toTelegramParts("")).toEqual([]);
  expect(toTelegramParts("```\n```")).toEqual([]);
  expect(toTelegramParts("\n  \n")).toEqual([]);
});

test("a part of blank lines after a full part is dropped", () => {
  const parts = toTelegramParts(`abcdefghijklmn${"\n".repeat(10)}`, 20);
  expect(parts).toHaveLength(1);
  expect(parts[0]?.markdown.trim()).toBe("abcdefghijklmn");
});

test("an empty code block in an answer sends only the text around it, with no refusal", async () => {
  await sender.sendAnswer(1, null, "```\n```");
  expect(telegram.callsTo("sendMessage")).toEqual([]);
  await sender.sendPlain(1, null, "\n\n");
  expect(telegram.callsTo("sendMessage")).toEqual([]);
  await sender.sendAnswer(1, null, "Here:\n```\n```");
  expect(telegram.sentTexts()).toEqual(["Here:"]);
});
