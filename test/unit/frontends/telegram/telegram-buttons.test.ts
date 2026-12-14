import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HttpTelegramApi, TelegramError } from "../../../../src/frontends/telegram/telegram-api.ts";
import {
  button,
  copyButton,
  refusesNewMarkup,
  usesNewMarkup,
  withoutNewMarkup,
} from "../../../../src/frontends/telegram/telegram-buttons.ts";
import { topicLink } from "../../../../src/frontends/telegram/telegram-chats.ts";
import { helpKeyboard, helpText, isHelpAction } from "../../../../src/frontends/telegram/telegram-help.ts";
import { TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";
import { topicColor } from "../../../../src/frontends/telegram/telegram-topic-colors.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";

// Button colors, the copy button, topic colors and topic links (#1383, part C).
let telegram: FakeTelegram;
let sender: TelegramSender;
let warnings: string[];

beforeEach(() => {
  telegram = new FakeTelegram();
  warnings = [];
  sender = new TelegramSender({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    sleep: () => Promise.resolve(),
    logger: {
      log: (_level, _message, fields) => {
        warnings.push(String(fields?.["method"]));
      },
    },
  });
});

afterEach(() => {
  telegram.stop();
});

describe("the button helpers", () => {
  test("a button carries its style only when it has one", () => {
    expect(button("Allow", "a:1:allow", "success")).toEqual({
      text: "Allow",
      callback_data: "a:1:allow",
      style: "success",
    });
    expect(button("Chats", "h:chats")).toEqual({ text: "Chats", callback_data: "h:chats" });
  });

  test("a copy button takes 1 to 256 characters", () => {
    expect(copyButton("Copy", "https://eva.example.ts.net")).toEqual({
      text: "Copy",
      copy_text: { text: "https://eva.example.ts.net" },
    });
    expect(copyButton("Copy", "")).toBeNull();
    expect(copyButton("Copy", "x".repeat(257))).toBeNull();
  });

  test("the plain markup drops styles, copy buttons and empty rows", () => {
    const markup = {
      inline_keyboard: [[button("Allow", "a", "success"), button("Deny", "d", "danger")], [copyButton("Copy", "x")]],
    };
    expect(usesNewMarkup(markup)).toBe(true);
    expect(withoutNewMarkup(markup)).toEqual({
      inline_keyboard: [
        [
          { text: "Allow", callback_data: "a" },
          { text: "Deny", callback_data: "d" },
        ],
      ],
    });
    expect(usesNewMarkup({ inline_keyboard: [[button("Chats", "h:chats")]] })).toBe(false);
    expect(withoutNewMarkup(null)).toBeNull();
    expect(withoutNewMarkup({ remove_keyboard: true })).toEqual({ remove_keyboard: true });
  });

  test("only a 400 about the markup counts as a refused new field", () => {
    expect(refusesNewMarkup(new TelegramError("sendMessage", 400, 'Bad Request: field "style" is unknown'))).toBe(true);
    expect(refusesNewMarkup(new TelegramError("sendMessage", 400, "Bad Request: BUTTON_TYPE_INVALID"))).toBe(true);
    expect(refusesNewMarkup(new TelegramError("sendMessage", 400, "Bad Request: BUTTON_DATA_INVALID"))).toBe(false);
    expect(refusesNewMarkup(new TelegramError("sendMessage", 400, "Bad Request: message text is empty"))).toBe(false);
    expect(refusesNewMarkup(new TelegramError("sendMessage", 429, "Too Many Requests: button"))).toBe(false);
    expect(refusesNewMarkup(new Error("button"))).toBe(false);
    for (const description of [
      "Bad Request: message is not modified: specified new message content and reply markup are exactly the same",
      "Bad Request: REPLY_MARKUP_TOO_LONG",
      "Bad Request: BUTTON_URL_INVALID",
      "Bad Request: can't parse inline keyboard button",
    ])
      expect(refusesNewMarkup(new TelegramError("editMessageText", 400, description))).toBe(false);
    expect(refusesNewMarkup(new TelegramError("sendMessage", 400, "Bad Request: unknown field in button"))).toBe(true);
  });
});

describe("the fallback of the new markup", () => {
  test("a refused style goes again without it, and later messages go plain at once", async () => {
    telegram.failNext("sendMessage", 400, 'Bad Request: can\'t parse inline keyboard button: field "style" is unknown');
    const keyboard = { inline_keyboard: [[button("Allow", "a:1:allow", "success")]] };
    expect(await sender.send(42, null, "Allow?", keyboard)).not.toBeNull();
    expect(await sender.send(42, null, "Again?", keyboard)).not.toBeNull();
    const sent = telegram.callsTo("sendMessage").map((call) => JSON.stringify(call.params["reply_markup"]));
    expect(sent).toHaveLength(3);
    expect(sent[0]).toContain("success");
    expect(sent[1]).not.toContain("success");
    expect(sent[2]).not.toContain("success");
    expect(warnings).toEqual(["sendMessage"]);
  });

  test("a plain retry that fails too keeps the colors for the next message", async () => {
    telegram.failNext("sendMessage", 400, 'Bad Request: field "style" is unknown', 2);
    const keyboard = { inline_keyboard: [[button("Allow", "a:1:allow", "success")]] };
    expect(await sender.send(42, null, "Allow?", keyboard)).toBeNull();
    expect(await sender.send(42, null, "Again?", keyboard)).not.toBeNull();
    const sent = telegram.callsTo("sendMessage").map((call) => JSON.stringify(call.params["reply_markup"]));
    expect(sent).toHaveLength(3);
    expect(sent[2]).toContain("success");
  });

  test("another refusal is no markup problem, and nothing goes twice", async () => {
    telegram.failNext("sendMessage", 400, "Bad Request: chat not found");
    expect(await sender.send(42, null, "Allow?", { inline_keyboard: [[button("A", "a", "success")]] })).toBeNull();
    expect(telegram.callsTo("sendMessage")).toHaveLength(1);
  });

  test("the fake refuses a style and a copy text that Telegram refuses", async () => {
    const refused = (markup: unknown): Promise<unknown> =>
      new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl })
        .call("sendMessage", { chat_id: 42, text: "x", reply_markup: markup })
        .catch((error: unknown) => error);
    expect(await refused({ inline_keyboard: [[{ text: "A", callback_data: "a", style: "red" }]] })).toBeInstanceOf(
      TelegramError,
    );
    expect(await refused({ inline_keyboard: [[{ text: "A" }]] })).toBeInstanceOf(TelegramError);
  });
});

describe("topics", () => {
  test("each kind of topic has its own color of the six", async () => {
    await sender.createTopic(42, "New chat", "assistant");
    await sender.createTopic(42, "Fix", "project");
    await sender.createTopic(42, "Daily", "schedule");
    const colors = telegram.callsTo("createForumTopic").map((call) => call.params["icon_color"]);
    expect(colors).toEqual([topicColor("assistant"), topicColor("project"), topicColor("schedule")]);
    expect(new Set(colors).size).toBe(3);
  });

  test("a refused color opens the topic without it, and no later topic has one", async () => {
    telegram.failNext("createForumTopic", 400, "Bad Request: TOPIC_ICON_COLOR_INVALID");
    expect((await sender.createTopic(42, "New chat", "assistant")).message_thread_id).toBeGreaterThan(0);
    await sender.createTopic(42, "Next", "assistant");
    expect(telegram.callsTo("createForumTopic").map((call) => call.params["icon_color"])).toEqual([
      topicColor("assistant"),
      undefined,
      undefined,
    ]);
  });

  test("another refusal of a topic is the caller's to handle", async () => {
    telegram.chatWithoutTopics(42);
    expect(await sender.createTopic(42, "New chat", "assistant").catch((error: unknown) => error)).toBeInstanceOf(
      TelegramError,
    );
  });

  test("a topic links in a supergroup, and in a private chat once the bot's name is known", () => {
    expect(topicLink(-1001234, 5, null)).toBe("https://t.me/c/1234/5");
    expect(topicLink(4242, 5, "eva_test_bot")).toBe("https://t.me/eva_test_bot/5");
    expect(topicLink(4242, 5, null)).toBeNull();
    expect(topicLink(-42, 5, "eva_test_bot")).toBeNull();
  });
});

describe("the help buttons", () => {
  test("the main actions show in rows of three, each with its command", () => {
    const rows = helpKeyboard().inline_keyboard;
    expect(rows.map((row) => row.length)).toEqual([3, 3, 1]);
    expect(rows.flat().map((entry) => entry.callback_data)).toEqual([
      "h:new",
      "h:chats",
      "h:stop",
      "h:status",
      "h:link",
      "h:sync",
      "h:update",
    ]);
    expect(isHelpAction("status")).toBe(true);
    expect(isHelpAction("restart")).toBe(false);
    expect(helpText([{ command: "new", description: "Start a new chat" }])).toContain("/new: Start a new chat");
  });
});
