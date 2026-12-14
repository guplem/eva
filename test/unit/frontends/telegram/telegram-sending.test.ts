/** The sender against the strict fake Telegram: limits, retries, fallbacks and gone topics. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { noRepeatPolicy, TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";
import { FakeTelegram, parseTelegramHtml } from "../../../support/fake-telegram.ts";

let telegram: FakeTelegram;
let sender: TelegramSender;
let sleeps: number[];
let gone: { chatId: number; topicId: number }[];

beforeEach(() => {
  telegram = new FakeTelegram();
  sleeps = [];
  gone = [];
  sender = new TelegramSender({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    // These tests check the classic messages; telegram-rich.test.ts checks the rich ones.
    classicMessages: () => true,
    topicGone: (chatId, topicId) => {
      gone.push({ chatId, topicId });
      return gone.length === 1 ? "The topic is gone." : null;
    },
  });
});

afterEach(() => {
  telegram.stop();
});

function delivered(): { text: string; params: Record<string, unknown> }[] {
  return telegram
    .callsTo("sendMessage")
    .filter((call) => call.result !== undefined)
    .map((call) => ({ text: String(call.params["text"]), params: call.params }));
}

/** The length that Telegram counts: the text after it parses the HTML. */
function parsedLength(params: Record<string, unknown>): number {
  const text = String(params["text"]);
  if (params["parse_mode"] !== "HTML") return text.length;
  const parsed = parseTelegramHtml(text);
  return parsed.ok ? parsed.text.length : Number.POSITIVE_INFINITY;
}

describe("length", () => {
  test("a wide table never passes 4096 characters after parsing, and nothing is lost", async () => {
    const rows = Array.from(
      { length: 300 },
      (_, index) => `| row ${String(index)} | ${index === 0 ? "x".repeat(80) : "y"} | z |`,
    );
    await sender.sendAnswer(1, null, ["| a | b | c |", "|---|---|---|", ...rows].join("\n"));
    const sent = delivered();
    expect(sent.length).toBe(telegram.callsTo("sendMessage").length);
    expect(sent.length).toBeGreaterThan(1);
    for (const message of sent) expect(parsedLength(message.params)).toBeLessThanOrEqual(4096);
    expect(sent.at(-1)?.text).toContain("row 299");
  });

  test("a plain send cut at 4096 never leaves half of an emoji", async () => {
    expect(await sender.send(1, null, `x${"😀".repeat(2_100)}`)).not.toBeNull();
    expect(delivered()[0]?.text.length).toBe(4095);
  });

  test("a lone half of an emoji in any text is replaced, so Telegram takes the call", async () => {
    await sender.quietCall("editMessageText", { chat_id: 1, message_id: 1, text: "ok \uD83D" });
    expect(telegram.callsTo("editMessageText")[0]?.params["text"]).toBe("ok �");
  });
});

describe("sound", () => {
  test("an answer in parts rings the phone once, with its last part", async () => {
    await sender.sendAnswer(1, null, Array.from({ length: 200 }, () => "w".repeat(60)).join("\n"));
    const flags = delivered().map((message) => message.params["disable_notification"]);
    expect(flags.length).toBeGreaterThan(1);
    expect(flags.at(-1)).toBeUndefined();
    expect(flags.slice(0, -1).every((flag) => flag === true)).toBe(true);
  });

  test("a quiet answer stays quiet in every part", async () => {
    await sender.sendAnswer(1, null, Array.from({ length: 200 }, () => "w".repeat(60)).join("\n"), true);
    expect(delivered().every((message) => message.params["disable_notification"] === true)).toBe(true);
  });

  test("plain text in parts rings the phone once, with its last part", async () => {
    await sender.sendPlain(1, null, Array.from({ length: 200 }, () => "w".repeat(60)).join("\n"));
    const flags = delivered().map((message) => message.params["disable_notification"]);
    expect(flags.length).toBeGreaterThan(1);
    expect(flags.at(-1)).toBeUndefined();
    expect(flags.slice(0, -1).every((flag) => flag === true)).toBe(true);
  });
});

describe("errors that would lose an answer", () => {
  test("a short 502 from Telegram goes again after a wait", async () => {
    telegram.failNext5xx("sendMessage");
    await sender.sendAnswer(1, null, "The answer.");
    expect(delivered()).toHaveLength(1);
    expect(sleeps).toEqual([1_000]);
  });

  test("a call that must not run twice does not go again after a 5xx", async () => {
    telegram.failNext5xx("createForumTopic");
    let failed = false;
    try {
      await sender.callWithRetry("createForumTopic", { chat_id: 1, name: "A" }, noRepeatPolicy);
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
    expect(telegram.callsTo("createForumTopic")).toHaveLength(1);
  });

  test("any other 400 sends the part again as plain text", async () => {
    telegram.failNext("sendMessage", 400, "Bad Request: message is too long");
    await sender.sendAnswer(1, null, "The **answer**.");
    expect(delivered().map((message) => message.text)).toEqual(["The **answer**."]);
    expect(delivered()[0]?.params["parse_mode"]).toBeUndefined();
  });

  test("a part that Telegram refuses after the retries is only logged", async () => {
    telegram.failNext5xx("sendMessage", 4);
    await sender.sendAnswer(1, null, "The answer.");
    expect(delivered()).toHaveLength(0);
  });
});

describe("a topic that the person deleted", () => {
  test("an answer goes to the main chat, after one line that says why", async () => {
    telegram.openTopic(1, 777);
    telegram.deleteTopicByPerson(777);
    await sender.sendAnswer(1, 777, "The answer.");
    expect(gone).toEqual([{ chatId: 1, topicId: 777 }]);
    expect(delivered().map((message) => [message.text, message.params["message_thread_id"]])).toEqual([
      ["The topic is gone.", undefined],
      ["The answer.", undefined],
    ]);
  });

  test("a message with buttons goes to the main chat, and its id comes back", async () => {
    telegram.failNext("sendMessage", 400, "Bad Request: TOPIC_CLOSED");
    const keyboard = { inline_keyboard: [[{ text: "Allow", callback_data: "a:1:allow" }]] };
    const messageId = await sender.send(1, 900, "Eva wants to run Bash", keyboard);
    expect(messageId).not.toBeNull();
    expect(delivered().at(-1)?.params["reply_markup"]).toEqual(keyboard);
  });

  test("a file goes to the main chat", async () => {
    telegram.openTopic(1, 777);
    telegram.deleteTopicByPerson(777, 1);
    await sender.upload("sendDocument", 1, 777, { field: "document", name: "a.txt", bytes: new Uint8Array([1]) });
    const uploads = telegram.callsTo("sendDocument");
    expect(uploads.map((call) => call.params["message_thread_id"])).toEqual(["777", undefined]);
    expect(uploads.at(-1)?.result).toBeDefined();
  });

  test("another 400 in a topic is no gone topic", async () => {
    telegram.openTopic(1, 777);
    telegram.failNext("sendMessage", 400, "Bad Request: chat not found");
    expect(await sender.send(1, 777, "hi")).toBeNull();
    expect(gone).toEqual([]);
  });
});

describe("uploads", () => {
  test("an upload goes again after a 429", async () => {
    telegram.failNext("sendDocument", 429, "Too Many Requests: retry after 3", 1, 3);
    await sender.upload("sendDocument", 1, null, { field: "document", name: "a.txt", bytes: new Uint8Array([1]) });
    expect(telegram.callsTo("sendDocument").at(-1)?.result).toBeDefined();
    expect(sleeps).toEqual([3_000]);
  });

  test("an upload does not go again after a 5xx, which can come after Telegram took it", async () => {
    telegram.failNext5xx("sendDocument");
    let failed = false;
    try {
      await sender.upload("sendDocument", 1, null, { field: "document", name: "a.txt", bytes: new Uint8Array([1]) });
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
    expect(telegram.callsTo("sendDocument")).toHaveLength(1);
  });
});
