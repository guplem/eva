/** Rich messages: an answer goes as one rich message, with a classic fallback when Telegram refuses it (#1383). */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";
import { escapeRichLine, toRichParts } from "../../../../src/frontends/telegram/telegram-rich.ts";
import type { Logger } from "../../../../src/shared/logger.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";

let telegram: FakeTelegram;
let classic: boolean;
let warnings: string[];
let gone: number[];

function newSender(): TelegramSender {
  const logger: Logger = {
    log: (level, message) => {
      if (level === "warn") warnings.push(message);
    },
  };
  return new TelegramSender({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    sleep: () => Promise.resolve(),
    logger,
    classicMessages: () => classic,
    topicGone: (_chatId, topicId) => {
      gone.push(topicId);
      return "The topic is gone.";
    },
  });
}

let sender: TelegramSender;

beforeEach(() => {
  telegram = new FakeTelegram();
  classic = false;
  warnings = [];
  gone = [];
  sender = newSender();
});

afterEach(() => {
  telegram.stop();
});

const richAnswer = [
  "# Plan",
  "",
  "- [ ] Buy milk",
  "- [x] Call the bank",
  "",
  "| Day | Task |",
  "|-----|------|",
  "| Mon | Gym  |",
].join("\n");

describe("an answer", () => {
  test("goes as one rich message with its Markdown intact", async () => {
    await sender.sendAnswer(1, null, richAnswer);
    expect(telegram.sentRichMarkdown()).toEqual([richAnswer]);
    expect(telegram.callsTo("sendMessage")).toEqual([]);
    expect(telegram.callsTo("sendRichMessage")[0]?.params["disable_notification"]).toBeUndefined();
  });

  test("keeps a price and a tag plain, and a code block verbatim", async () => {
    await sender.sendAnswer(1, null, ["It costs $5 and $10, see <config>.", "```", "echo $HOME <x>", "```"].join("\n"));
    expect(telegram.sentRichMarkdown()).toEqual([
      ["It costs \\$5 and \\$10, see \\<config>.", "```", "echo $HOME <x>", "```"].join("\n"),
    ]);
  });

  test("goes as classic messages when the setting asks for them", async () => {
    classic = true;
    await sender.sendAnswer(1, null, richAnswer);
    expect(telegram.callsTo("sendRichMessage")).toEqual([]);
    expect(telegram.sentTexts().join("\n")).toContain("Buy milk");
  });

  test("a quiet answer makes no sound", async () => {
    await sender.sendAnswer(1, null, "Hello", true);
    expect(telegram.callsTo("sendRichMessage")[0]?.params["disable_notification"]).toBe(true);
  });
});

describe("a refusal", () => {
  test("sends the same answer as classic HTML once, with nothing doubled", async () => {
    telegram.refuseRichMessages();
    await sender.sendAnswer(1, null, richAnswer);
    expect(telegram.sentRichMarkdown()).toEqual([]);
    const texts = telegram.sentTexts();
    expect(texts.join("\n")).toContain("Buy milk");
    expect(texts.join("\n").split("Buy milk").length).toBe(2);
    expect(telegram.callsTo("sendMessage")[0]?.params["parse_mode"]).toBe("HTML");
  });

  test("two refusals in a row turn rich messages off for the process, with one warning", async () => {
    telegram.refuseRichMessages();
    await sender.sendAnswer(1, null, "One");
    expect(warnings).toEqual([]);
    await sender.sendAnswer(1, null, "Two");
    await sender.sendAnswer(1, null, "Three");
    expect(telegram.callsTo("sendRichMessage").length).toBe(2);
    expect(telegram.sentTexts()).toEqual(["One", "Two", "Three"]);
    expect(warnings.length).toBe(1);
  });

  test("a rich message that Telegram takes between two refusals starts the count again", async () => {
    telegram.failNext("sendRichMessage", 400, "Bad Request: can't parse rich message");
    await sender.sendAnswer(1, null, "One");
    await sender.sendAnswer(1, null, "Two");
    telegram.failNext("sendRichMessage", 400, "Bad Request: can't parse rich message");
    await sender.sendAnswer(1, null, "Three");
    await sender.sendAnswer(1, null, "Four");
    expect(telegram.sentRichMarkdown()).toEqual(["Two", "Four"]);
    expect(telegram.sentTexts()).toEqual(["One", "Three"]);
  });

  test("a blocked chat is no rich refusal", async () => {
    telegram.failNext("sendRichMessage", 403, "Forbidden: bot was blocked by the user", 2);
    await sender.sendAnswer(1, null, "One");
    await sender.sendAnswer(1, null, "Two");
    await sender.sendAnswer(1, null, "Three");
    expect(telegram.sentRichMarkdown()).toEqual(["Three"]);
  });
});

describe("retries and topics", () => {
  test("a 429 waits and sends the rich message again", async () => {
    telegram.failNext("sendRichMessage", 429, "Too Many Requests: retry after 1", 1, 1);
    await sender.sendAnswer(1, null, "Hello");
    expect(telegram.sentRichMarkdown()).toEqual(["Hello"]);
    expect(telegram.callsTo("sendMessage")).toEqual([]);
  });

  test("a 5xx that never ends loses no other part and falls back to nothing twice", async () => {
    telegram.failNext5xx("sendRichMessage", 10);
    await sender.sendAnswer(1, null, "Hello");
    expect(telegram.callsTo("sendMessage")).toEqual([]);
    expect(warnings).toEqual(["A Telegram call failed."]);
  });

  test("a topic that is gone sends the rich message to the main chat", async () => {
    await sender.sendAnswer(1, 77, "Hello");
    expect(gone).toEqual([77]);
    const rich = telegram.callsTo("sendRichMessage").filter((call) => call.result !== undefined);
    expect(rich.map((call) => call.params["message_thread_id"])).toEqual([undefined]);
    expect(telegram.sentRichMarkdown()).toEqual(["Hello"]);
    expect(telegram.sentTexts()).toEqual(["The topic is gone."]);
  });
});

describe("a long answer", () => {
  test("goes in parts at block borders, and only the last one rings", async () => {
    const lines = Array.from({ length: 400 }, (_, index) => `- item ${String(index)}`);
    await sender.sendAnswer(1, null, lines.join("\n"));
    const calls = telegram.callsTo("sendRichMessage");
    expect(calls.length).toBeGreaterThan(1);
    expect(calls.every((call) => call.result !== undefined)).toBe(true);
    expect(calls.slice(0, -1).every((call) => call.params["disable_notification"] === true)).toBe(true);
    expect(calls.at(-1)?.params["disable_notification"]).toBeUndefined();
    expect(telegram.sentRichMarkdown().join("\n")).toBe(lines.join("\n"));
  });

  test("a code block too long for one message goes in closed parts", () => {
    const body = Array.from({ length: 50 }, (_, index) => `line ${String(index)} $x`);
    const parts = toRichParts(["```sh", ...body, "```"].join("\n"), { characters: 200, blocks: 450 });
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.rich.startsWith("```sh\n")).toBe(true);
      expect(part.rich.endsWith("\n```")).toBe(true);
      expect(part.rich.length).toBeLessThanOrEqual(200);
    }
    expect(parts.flatMap((part) => part.rich.split("\n").slice(1, -1))).toEqual(body);
  });

  test("a table too long for one message repeats its header in each part", () => {
    const rows = Array.from({ length: 30 }, (_, index) => `| ${String(index)} | a |`);
    const parts = toRichParts(["| n | v |", "|---|---|", ...rows].join("\n"), { characters: 120, blocks: 450 });
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.rich.startsWith("| n | v |\n|---|---|\n")).toBe(true);
  });

  test("a refusal sends the whole long answer as classic messages, each item once", async () => {
    const lines = Array.from({ length: 400 }, (_, index) => `- item ${String(index)}`);
    telegram.refuseRichMessages();
    await sender.sendAnswer(1, null, lines.join("\n"));
    expect(telegram.callsTo("sendRichMessage").length).toBe(1);
    const shown = telegram.sentTexts().join("\n");
    expect(shown.match(/item 0\b/g)?.length).toBe(1);
    expect(shown.match(/item 399\b/g)?.length).toBe(1);
  });
});

describe("escapes", () => {
  test("keep plain text plain", () => {
    expect(escapeRichLine("a == b, x || y, R&D &copy; &amp;")).toBe("a \\=\\= b, x \\|\\| y, R&D \\&copy; &amp;");
    expect(escapeRichLine("| a || b |", true)).toBe("| a || b |");
    expect(escapeRichLine("see <b>bold</b> and <script> and <!-- c --> and 1 < 2")).toBe(
      "see <b>bold</b> and \\<script> and \\<!-- c --> and 1 < 2",
    );
  });

  test("leave inline code and an escape of the model as they are", () => {
    expect(escapeRichLine("run `echo $HOME` or ``a ` $b`` then \\$5")).toBe("run `echo $HOME` or ``a ` $b`` then \\$5");
    expect(escapeRichLine("an open ` tick $")).toBe("an open ` tick \\$");
  });

  test("an empty answer gives one empty part", () => {
    expect(toRichParts("")).toEqual([{ rich: "", markdown: "" }]);
  });
});
