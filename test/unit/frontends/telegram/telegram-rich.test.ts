/** Rich messages: an answer goes as one rich message, with a classic fallback when Telegram refuses it (#1383). */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HttpTelegramApi, TelegramError, type TelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";
import { escapeRichLine, needsRich, toRichParts } from "../../../../src/frontends/telegram/telegram-rich.ts";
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
    await sender.sendAnswer(
      1,
      null,
      ["# Note", "It costs $5 and $10, see <config>.", "```", "echo $HOME <x>", "```"].join("\n"),
    );
    expect(telegram.sentRichMarkdown()).toEqual([
      ["# Note", "It costs \\$5 and \\$10, see \\<config>.", "```", "echo $HOME <x>", "```"].join("\n"),
    ]);
  });

  test("goes as classic messages when the setting asks for them", async () => {
    classic = true;
    await sender.sendAnswer(1, null, richAnswer);
    expect(telegram.callsTo("sendRichMessage")).toEqual([]);
    expect(telegram.sentTexts().join("\n")).toContain("Buy milk");
  });

  test("a quiet answer makes no sound", async () => {
    await sender.sendAnswer(1, null, "# Hello", true);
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
    await sender.sendAnswer(1, null, "# One");
    expect(warnings).toEqual([]);
    await sender.sendAnswer(1, null, "# Two");
    await sender.sendAnswer(1, null, "# Three");
    expect(telegram.callsTo("sendRichMessage").length).toBe(2);
    expect(telegram.sentTexts()).toEqual(["<b>One</b>", "<b>Two</b>", "<b>Three</b>"]);
    expect(warnings.length).toBe(1);
  });

  test("a rich message that Telegram takes between two refusals starts the count again", async () => {
    telegram.failNext("sendRichMessage", 404, "Not Found: method not found");
    await sender.sendAnswer(1, null, "# One");
    await sender.sendAnswer(1, null, "# Two");
    telegram.failNext("sendRichMessage", 404, "Not Found: method not found");
    await sender.sendAnswer(1, null, "# Three");
    await sender.sendAnswer(1, null, "# Four");
    expect(telegram.sentRichMarkdown()).toEqual(["# Two", "# Four"]);
    expect(telegram.sentTexts()).toEqual(["<b>One</b>", "<b>Three</b>"]);
  });

  test("a blocked chat is no rich refusal", async () => {
    telegram.failNext("sendRichMessage", 403, "Forbidden: bot was blocked by the user", 2);
    await sender.sendAnswer(1, null, "# One");
    await sender.sendAnswer(1, null, "# Two");
    await sender.sendAnswer(1, null, "# Three");
    expect(telegram.sentRichMarkdown()).toEqual(["# Three"]);
  });
});

describe("retries and topics", () => {
  test("a 429 waits and sends the rich message again", async () => {
    telegram.failNext("sendRichMessage", 429, "Too Many Requests: retry after 1", 1, 1);
    await sender.sendAnswer(1, null, "# Hello");
    expect(telegram.sentRichMarkdown()).toEqual(["# Hello"]);
    expect(telegram.callsTo("sendMessage")).toEqual([]);
  });

  test("a 5xx that never ends sends that part as classic HTML", async () => {
    telegram.failNext5xx("sendRichMessage", 10);
    const sent = await sender.sendAnswer(1, null, "# Hello");
    expect(sent).toBe(true);
    expect(telegram.sentRichMarkdown()).toEqual([]);
    expect(telegram.sentTexts()).toEqual(["<b>Hello</b>"]);
    expect(warnings).toEqual(["A Telegram call failed."]);
  });

  test("a 5xx on a later part sends that part and the rest as classic HTML, each item once", async () => {
    const http = new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl });
    let richCalls = 0;
    const api: TelegramApi = {
      call: (method, params) => {
        if (method === "sendRichMessage" && ++richCalls >= 2)
          return Promise.reject(new TelegramError(method, 502, "Bad Gateway"));
        return http.call(method, params);
      },
      upload: (method, params, file) => http.upload(method, params, file),
      download: (path) => http.download(path),
    };
    const failing = new TelegramSender({ api, sleep: () => Promise.resolve() });
    const lines = Array.from({ length: 400 }, (_, index) => `- [ ] item ${String(index)}`);
    const sent = await failing.sendAnswer(1, null, lines.join("\n"));
    expect(sent).toBe(true);
    expect(telegram.sentRichMarkdown().length).toBe(1);
    const shown = [...telegram.sentRichMarkdown(), ...telegram.sentTexts()].join("\n");
    expect(shown.match(/item 0\b/g)?.length).toBe(1);
    expect(shown.match(/item 399\b/g)?.length).toBe(1);
  });

  test("a topic that is gone sends the rich message to the main chat", async () => {
    await sender.sendAnswer(1, 77, "# Hello");
    expect(gone).toEqual([77]);
    const rich = telegram.callsTo("sendRichMessage").filter((call) => call.result !== undefined);
    expect(rich.map((call) => call.params["message_thread_id"])).toEqual([undefined]);
    expect(telegram.sentRichMarkdown()).toEqual(["# Hello"]);
    expect(telegram.sentTexts()).toEqual(["The topic is gone."]);
  });
});

describe("a long answer", () => {
  test("goes in parts at block borders, and only the last one rings", async () => {
    const lines = Array.from({ length: 400 }, (_, index) => `- [ ] item ${String(index)}`);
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
    const lines = Array.from({ length: 400 }, (_, index) => `- [ ] item ${String(index)}`);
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
      "see <b>bold</b> and \\<script> and \\<!-- c --> and 1 \\< 2",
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

describe("code inside other blocks", () => {
  const richOf = (markdown: string): string =>
    toRichParts(markdown)
      .map((part) => part.rich)
      .join("\n");

  test("a fence inside a list item keeps its indented closing line, so the rest stays prose", () => {
    const answer = ["1. Run:", "   ```bash", "   echo $HOME", "   ```", "2. Then pay $5"].join("\n");
    expect(richOf(answer)).toBe(["1. Run:", "   ```bash", "   echo $HOME", "   ```", "2. Then pay \\$5"].join("\n"));
  });

  test("each part of a long block in a list item closes with the same indented line", () => {
    const body = Array.from({ length: 40 }, (_, index) => `   line ${String(index)}`);
    const parts = toRichParts(["1. Run:", "   ```sh", ...body, "   ```", "2. Done $5"].join("\n"), {
      characters: 150,
      blocks: 450,
    });
    const code = parts.filter((part) => part.rich.includes("```"));
    expect(code.length).toBeGreaterThan(1);
    for (const part of code.slice(0, -1)) expect(part.rich.endsWith("\n   ```")).toBe(true);
    expect(code.at(-1)?.rich.endsWith("\n   ```\n2. Done \\$5")).toBe(true);
  });

  test("a fence on a list marker's line is code, and the text after it is prose again", () => {
    const answer = ["- ```bash", "  echo $HOME", "  ```", "- next costs $5"].join("\n");
    expect(richOf(answer)).toBe(["- ```bash", "  echo $HOME", "  ```", "- next costs \\$5"].join("\n"));
  });

  test("a long block on a list marker's line opens each later part with no second list item", () => {
    const body = Array.from({ length: 40 }, (_, index) => `  line ${String(index)}`);
    const parts = toRichParts(["- ```sh", ...body, "  ```"].join("\n"), { characters: 150, blocks: 450 });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]?.rich.startsWith("- ```sh\n")).toBe(true);
    for (const part of parts.slice(1)) expect(part.rich.startsWith("  ```sh\n")).toBe(true);
  });

  test("a fence inside a quote is code", () => {
    const answer = ["> ```js", "> let a = $x", "> ```", "> after $5"].join("\n");
    expect(richOf(answer)).toBe(["> ```js", "> let a = $x", "> ```", "> after \\$5"].join("\n"));
  });

  test("an indented code block stays verbatim, but an indented line of a list item is prose", () => {
    expect(richOf(["Text", "", "    echo $HOME", "    a == b", "", "after $5"].join("\n"))).toBe(
      ["Text", "", "    echo $HOME", "    a == b", "", "after \\$5"].join("\n"),
    );
    expect(richOf(["- item", "", "    more $5"].join("\n"))).toBe(["- item", "", "    more \\$5"].join("\n"));
    expect(richOf(["Text", "    not code $5"].join("\n"))).toBe(["Text", "    not code \\$5"].join("\n"));
  });
});

describe("escapes of images and tags", () => {
  test("an inline image becomes a plain link, but stays as it is in inline code", () => {
    expect(escapeRichLine("see ![plan](plan.png) and `![x](y)`")).toBe("see \\![plan](plan.png) and `![x](y)`");
  });

  test("keep only a tag of the exact allowed shape", () => {
    expect(escapeRichLine("if a<b and c>d")).toBe("if a\\<b and c>d");
    expect(escapeRichLine("<b>x</b><br><br/><br /><details><summary>s</summary></details>")).toBe(
      "<b>x</b><br><br/><br /><details><summary>s</summary></details>",
    );
    expect(escapeRichLine('<details open> <b class="x"> <i/>')).toBe('\\<details open> \\<b class="x"> \\<i/>');
  });
});

describe("a broken emoji", () => {
  test("goes as a rich message with the lone half replaced", async () => {
    await sender.sendAnswer(1, null, "# Done \uD83D");
    expect(telegram.sentRichMarkdown()).toEqual(["# Done �"]);
    expect(telegram.callsTo("sendMessage")).toEqual([]);
  });
});

describe("the choice between rich and classic", () => {
  test("an answer goes as a rich message only when it has a table, a heading or a task list", () => {
    expect(needsRich("# Plan")).toBe(true);
    expect(needsRich("Text\n  ### Small heading")).toBe(true);
    expect(needsRich("- [ ] Buy milk")).toBe(true);
    expect(needsRich("1. [x] Done")).toBe(true);
    expect(needsRich("| a | b |\n|---|---|\n| 1 | 2 |")).toBe(true);
  });

  test("any other answer goes the classic way", () => {
    expect(needsRich("Hello **you**, it costs $5.\n- a list\n> a quote")).toBe(false);
    expect(needsRich("#hashtag and a | pipe |")).toBe(false);
    expect(needsRich(["```md", "# not a heading", "| a | b |", "|---|---|", "```"].join("\n"))).toBe(false);
    expect(needsRich(["- ```md", "  # not a heading", "  ```"].join("\n"))).toBe(false);
    expect(needsRich(["Text", "", "    # not a heading"].join("\n"))).toBe(false);
  });

  test("a plain answer goes as classic HTML, with no rich call", async () => {
    await sender.sendAnswer(1, null, "Hello **you**, it costs $5.");
    expect(telegram.callsTo("sendRichMessage")).toEqual([]);
    expect(telegram.sentTexts()).toEqual(["Hello <b>you</b>, it costs $5."]);
  });
});

describe("the count of refusals", () => {
  test("a refusal of one answer's content sends only that answer classic", async () => {
    telegram.failNext("sendRichMessage", 400, "Bad Request: RICH_MESSAGE_TOO_MANY_BLOCKS", 2);
    await sender.sendAnswer(1, null, "# One");
    telegram.failNext("sendRichMessage", 400, "Bad Request: can't parse rich message: unexpected end", 1);
    await sender.sendAnswer(1, null, "# Two");
    await sender.sendAnswer(1, null, "# Three");
    expect(telegram.sentTexts()).toEqual(["<b>One</b>", "<b>Two</b>"]);
    expect(telegram.sentRichMarkdown()).toEqual(["# Three"]);
    expect(warnings).toEqual([]);
  });

  test("two refusals of content in a row that say unknown or not found keep rich messages on", async () => {
    telegram.failNext("sendRichMessage", 400, "Bad Request: unknown tag", 1);
    await sender.sendAnswer(1, null, "# One");
    telegram.failNext("sendRichMessage", 400, "Bad Request: custom emoji not found", 1);
    await sender.sendAnswer(1, null, "# Two");
    await sender.sendAnswer(1, null, "# Three");
    expect(telegram.sentRichMarkdown()).toEqual(["# Three"]);
    expect(warnings).toEqual([]);
  });

  test("two refusals that name the method turn rich messages off", async () => {
    telegram.failNext("sendRichMessage", 400, "Bad Request: method sendRichMessage not found", 1);
    await sender.sendAnswer(1, null, "# One");
    telegram.failNext("sendRichMessage", 400, "Bad Request: unknown method", 1);
    await sender.sendAnswer(1, null, "# Two");
    await sender.sendAnswer(1, null, "# Three");
    expect(telegram.sentRichMarkdown()).toEqual([]);
    expect(warnings.length).toBe(1);
  });

  test("two refusals of the method in a row turn rich messages off, a 404 too", async () => {
    telegram.failNext("sendRichMessage", 404, "Not Found", 2);
    await sender.sendAnswer(1, null, "# One");
    await sender.sendAnswer(1, null, "# Two");
    await sender.sendAnswer(1, null, "# Three");
    expect(telegram.callsTo("sendRichMessage").length).toBe(2);
    expect(warnings.length).toBe(1);
  });

  test("five refusals in a row of any kind turn rich messages off", async () => {
    telegram.failNext("sendRichMessage", 400, "Bad Request: RICH_MESSAGE_TOO_LONG", 10);
    for (const word of ["One", "Two", "Three", "Four", "Five", "Six"]) await sender.sendAnswer(1, null, `# ${word}`);
    expect(telegram.callsTo("sendRichMessage").length).toBe(5);
    expect(telegram.sentTexts().length).toBe(6);
    expect(warnings.length).toBe(1);
  });
});
