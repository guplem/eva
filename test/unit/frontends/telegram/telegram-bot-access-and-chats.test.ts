import { beforeEach, describe, expect, test } from "bun:test";
import { HttpTelegramApi, TelegramError, type TelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import {
  owner,
  readNote,
  telegram,
  engine,
  eva,
  paired,
  sleeps,
  logs,
  createEva,
  createBot,
  settle,
  useTelegramBot,
} from "./telegram-bot-support.ts";

let clock: Date;
// A chat name is one more model call after a turn, which a test that counts calls would see (#1288).
let chatNamesOn: boolean;
/** The answer to the explanation of an approval. Null fails the call. */
let explanation: FakeTurnScript | null;

beforeEach(() => {
  chatNamesOn = false;
  explanation = null;
  clock = new Date("2026-10-14T10:30:00Z");
});
useTelegramBot({ clock: () => clock, chatNamesOn: () => chatNamesOn, explanation: () => explanation });

/** The last word of each version read in `tool-versions.ts`. */
const versionReads = new Set(["--version", "-version", "--help", "version"]);

describe("access (lessons 63, 127)", () => {
  test("a stranger's chat hears only that the bot is private, and starts nothing", async () => {
    const bot = createBot();
    telegram.sendText(999, "hello");
    await settle(bot, () => telegram.sentTexts().length > 0);
    expect(telegram.sentTexts()[0]).toBe("This bot is private.");
    expect(eva.sessions.list()).toEqual([]);
  });

  test("with no chat allowed yet, the pairing code allows the chat that sends it", async () => {
    const bot = createBot(null);
    telegram.sendText(owner, "hello");
    telegram.sendText(owner, "PAIR-1234");
    await settle(bot, () => paired.length > 0);
    // A person on a phone finds the code on Eva's page, not with a terminal command.
    expect(telegram.sentTexts()[0]).toContain("Settings, Connections");
    expect(paired).toEqual([owner]);
    expect(telegram.sentTexts().at(-1)).toContain("Paired");
    telegram.sendText(owner, "now I am in");
    await settle(bot, () => engine.requests.length > 0);
  });

  test("a message that fails gets a reply with the reason, in its own topic", async () => {
    eva.stop();
    createEva(undefined, systemProcessRunner, {}, null);
    const bot = createBot();
    telegram.sendText(owner, "hi", 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("The message failed:")));
    const reply = telegram.callsTo("sendMessage").at(-1);
    expect(String(reply?.params["text"])).toContain("Eva needs your vault.");
    expect(reply?.params["message_thread_id"]).toBe(500);
    expect(logs.some((log) => log.message === "A Telegram update failed.")).toBe(true);
  });

  test("a button press that fails gets a reply in the topic of its message", async () => {
    const bot = createBot();
    // Data that is no text makes the handler throw, as any bug in a button's work would.
    telegram.pressButton(owner, 5 as unknown as string, 700);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("The message failed:")));
    expect(telegram.callsTo("sendMessage").at(-1)?.params["message_thread_id"]).toBe(700);
  });

  test("a failure from another chat, or from another person in the paired chat, gets no reply", async () => {
    const bot = createBot(owner, { allowedUserId: owner });
    // A text that is no string makes the handler throw before it checks who sent it.
    telegram.sendMessageWith(999, { text: 5 });
    telegram.sendMessageWith(owner, { text: 5, from: { id: 777 } });
    telegram.sendMessageWith(owner, { text: 5 });
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("The message failed:")));
    expect(logs.filter((log) => log.message === "A Telegram update failed.")).toHaveLength(3);
    expect(telegram.callsTo("sendMessage").map((call) => call.params["chat_id"])).toEqual([owner]);
  });

  test("the reply to a failed message goes once, with no wait, since the failure can be a flood", async () => {
    eva.stop();
    createEva(undefined, systemProcessRunner, {}, null);
    const bot = createBot();
    telegram.failNext("sendMessage", 429, "Too Many Requests: retry after 5", 1, 5);
    telegram.sendText(owner, "hi");
    await settle(bot, () => logs.some((log) => log.message.includes("Telegram call failed")));
    expect(sleeps).toEqual([]);
    expect(telegram.callsTo("sendMessage")).toHaveLength(1);
  });

  test("the reply to a failed message goes once even when Telegram asks for no wait", async () => {
    eva.stop();
    createEva(undefined, systemProcessRunner, {}, null);
    const bot = createBot();
    telegram.failNext("sendMessage", 429, "Too Many Requests: retry after 0", 3, 0);
    telegram.sendText(owner, "hi");
    await settle(bot, () => logs.some((log) => log.message.includes("Telegram call failed")));
    expect(telegram.callsTo("sendMessage")).toHaveLength(1);
  });
});

describe("device login", () => {
  function deviceQuestion(): { text: string; buttons: string } | undefined {
    const call = telegram.callsTo("sendMessage").find((sent) => String(sent.params["text"]).startsWith("A browser"));
    return call === undefined
      ? undefined
      : { text: String(call.params["text"]), buttons: JSON.stringify(call.params["reply_markup"]) };
  }

  test("a request asks the paired chat with the code and the account, and Allow lets the browser in", async () => {
    const bot = createBot();
    expect(eva.deviceLogins.canApprove()).toBe(true);
    const request = eva.deviceLogins.request("owner@example.com", "owner@example.com, a phone");
    await settle(bot, () => deviceQuestion() !== undefined);
    expect(deviceQuestion()?.text).toBe(
      `A browser wants to open Eva (code ${request.code}, account owner@example.com). Allow?`,
    );
    expect(deviceQuestion()?.buttons).toContain(`l:${request.id}:allow`);
    expect(deviceQuestion()?.buttons).toContain(`l:${request.id}:deny`);
    telegram.pressButton(owner, `l:${request.id}:allow`);
    await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
    expect(String(telegram.callsTo("editMessageText")[0]?.params["text"])).toEndWith("\n\nAllowed");
    expect(telegram.callsTo("answerCallbackQuery")[0]?.params["text"]).toBe("Allowed");
    expect(eva.deviceLogins.check(request.id, "owner@example.com").state).toBe("allowed");
  });

  test("Deny refuses the browser", async () => {
    const bot = createBot();
    const request = eva.deviceLogins.request("owner@example.com", "x");
    await settle(bot, () => deviceQuestion() !== undefined);
    telegram.pressButton(owner, `l:${request.id}:deny`);
    await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
    expect(String(telegram.callsTo("editMessageText")[0]?.params["text"])).toEndWith("\n\nDenied");
    expect(eva.deviceLogins.check(request.id, "owner@example.com")).toEqual({ state: "denied" });
  });

  test("a press after the request expired says so, and lets nobody in", async () => {
    const bot = createBot();
    const request = eva.deviceLogins.request("owner@example.com", "x");
    await settle(bot, () => deviceQuestion() !== undefined);
    clock = new Date(clock.getTime() + 6 * 60_000);
    telegram.pressButton(owner, `l:${request.id}:allow`);
    await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
    expect(String(telegram.callsTo("editMessageText")[0]?.params["text"])).toEndWith("\n\nThis request expired.");
    expect(eva.deviceLogins.check(request.id, "owner@example.com")).toEqual({ state: "expired" });
  });

  for (const [answer, shown] of [
    ["allow", "Allowed"],
    ["deny", "Denied"],
  ] as const) {
    test(`${answer} from another approver, such as the web page, closes the question`, async () => {
      const bot = createBot();
      const request = eva.deviceLogins.request("owner@example.com", "x");
      await settle(bot, () => deviceQuestion() !== undefined);
      eva.deviceLogins.answer(request.id, answer);
      await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
      expect(String(telegram.callsTo("editMessageText")[0]?.params["text"])).toEndWith(`\n\n${shown}`);
      expect(JSON.stringify(telegram.callsTo("editMessageText")[0]?.params)).not.toContain("inline_keyboard");
    });
  }

  test("a stranger's press lets nobody in", async () => {
    const bot = createBot();
    const request = eva.deviceLogins.request("owner@example.com", "x");
    await settle(bot, () => deviceQuestion() !== undefined);
    telegram.pressButton(999, `l:${request.id}:allow`);
    await settle(bot, () => telegram.callsTo("answerCallbackQuery").length === 1);
    expect(eva.deviceLogins.check(request.id, "owner@example.com")).toEqual({ state: "pending" });
  });

  test("a bot with no paired chat, or a stopped bot, cannot confirm a device", async () => {
    const unpaired = createBot(null);
    expect(eva.deviceLogins.canApprove()).toBe(false);
    await unpaired.stop();
    const paired = createBot();
    expect(eva.deviceLogins.canApprove()).toBe(true);
    await paired.stop();
    expect(eva.deviceLogins.canApprove()).toBe(false);
  });

  test("an error text in the chat is redacted (lesson 95)", async () => {
    const secretShaped = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const bot = createBot(owner, { transcribe: () => Promise.reject(new Error(`whisper read ${secretShaped}`)) });
    telegram.sendFile(owner, "voice", new Uint8Array([1]));
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]).toBe("The voice note could not be transcribed: whisper read [redacted]");
  });
});

describe("a group chat (security review)", () => {
  test("pairing keeps the person who paired, and only that person may act or press a button", async () => {
    // The reply to /status waits for the version of each tool. The real tools can take more than
    // 12 seconds on the Windows runner, and this test is about access, not versions.
    createEva(undefined, {
      run: (command, options) =>
        versionReads.has(command.at(-1) ?? "")
          ? Promise.resolve({ exitCode: 0, stdout: "1.0.0\n", stderr: "" })
          : systemProcessRunner.run(command, options),
    });
    const group = -1001;
    const bot = createBot(null);
    telegram.sendText(group, "PAIR-1234", undefined, owner);
    await settle(bot, () => paired.length > 0);
    telegram.sendText(group, "do something", undefined, 777);
    telegram.pressButton(group, "s:morning", undefined, 777);
    telegram.sendText(group, "/status", undefined, owner);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Vault sync")));
    expect(engine.requests).toEqual([]);
    expect(telegram.sentTexts().filter((text) => text.includes("No work"))).toEqual([]);
  });
});

describe("chats", () => {
  test("a message in the main chat starts an Assistant chat, and the answer comes back as HTML", async () => {
    createEva((request) => FakeEngine.answer(request, "**Done**: stored it."));
    const bot = createBot();
    telegram.sendText(owner, "Store a note");
    await settle(bot, () =>
      telegram.callsTo("sendMessage").some((call) => String(call.params["text"]).includes("<b>Done</b>")),
    );
    const session = eva.sessions.list()[0];
    expect(session).toMatchObject({ mode: "assistant", source: "telegram" });
    expect(telegram.callsTo("sendMessage").at(-1)?.params).toMatchObject({ chat_id: owner, parse_mode: "HTML" });
  });

  test("each answer block goes out while the turn still runs (issue #40)", async () => {
    let finish: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    createEva((request) =>
      (async function* () {
        const [, end] = FakeEngine.answer(request, "Second part.");
        yield { kind: "text" as const, text: "First part.", messageId: "m1" };
        yield readNote;
        await finished;
        yield { kind: "text" as const, text: "Second part.", messageId: "m2" };
        if (end !== undefined) yield end;
      })(),
    );
    const bot = createBot();
    telegram.sendText(owner, "Tell me");
    await settle(bot, () => telegram.sentTexts().includes("First part."));
    expect(telegram.sentTexts()).not.toContain("Second part.");
    finish();
    await settle(bot, () => telegram.sentTexts().includes("Second part."));
  });

  test("only the block that ends the turn rings the phone, as the whole answer did", async () => {
    createEva((request) => {
      const [, end] = FakeEngine.answer(request, "done");
      return [
        { kind: "text", text: "Let me look.", messageId: "m1" },
        readNote,
        { kind: "text", text: "Still on it.", messageId: "m2" },
        { kind: "tool_finished", toolUseId: "t1", isError: false },
        { kind: "text", text: "Here is the answer.", messageId: "m3" },
        ...(end === undefined ? [] : [end]),
      ];
    });
    const bot = createBot();
    telegram.sendText(owner, "Look");
    await settle(bot, () => telegram.sentTexts().includes("Here is the answer."));
    const quiet = (text: string): unknown =>
      telegram.callsTo("sendMessage").find((call) => call.params["text"] === text)?.params["disable_notification"];
    expect(quiet("Let me look.")).toBe(true);
    expect(quiet("Still on it.")).toBe(true);
    expect(quiet("Here is the answer.")).toBeUndefined();
  });

  test("ignores the streamed pieces, which never release a held block early (issue 117)", async () => {
    createEva((request) => {
      const [, end] = FakeEngine.answer(request, "done");
      return [
        { kind: "text_delta", text: "Here is " },
        { kind: "text", text: "Here is the answer.", messageId: "m1" },
        { kind: "text_delta", text: "stray piece " },
        ...(end === undefined ? [] : [end]),
      ];
    });
    const bot = createBot();
    telegram.sendText(owner, "Look");
    await settle(bot, () => telegram.sentTexts().includes("Here is the answer."));
    const answer = telegram.callsTo("sendMessage").find((call) => call.params["text"] === "Here is the answer.");
    expect(answer?.params["disable_notification"]).toBeUndefined();
    expect(telegram.sentTexts().join("\n")).not.toContain("Here is \n");
    expect(telegram.sentTexts().join("\n")).not.toContain("stray");
  });

  test("a message to a closed chat gets a reply that says so, and starts no turn (issue 521)", async () => {
    createEva();
    const bot = createBot();
    telegram.sendText(owner, "one");
    await settle(bot, () => engine.requests.some((request) => request.mode === "assistant"));
    await eva.idle();
    const [chat] = eva.sessions.list();
    if (chat === undefined) throw new Error("The test needs one chat.");
    eva.sessions.close(chat.id);
    const turns = engine.requests.length;
    telegram.sendText(owner, "two");
    await settle(bot, () => telegram.sentTexts().filter((text) => text.includes("closed this chat")).length >= 2);
    expect(engine.requests.length).toBe(turns);
  });

  test("a chat that the web app marks as seen never releases a held block early (issue 381)", async () => {
    createEva((request, turnNumber) => {
      const [, end] = FakeEngine.answer(request, "done");
      if (turnNumber === 1) return FakeEngine.answer(request, "First answer.");
      return (async function* () {
        yield { kind: "text", text: "Second answer.", messageId: "m2" } as const;
        // The person reads the first answer in the web app while this turn runs.
        await Bun.sleep(0);
        const [session] = eva.sessions.list();
        eva.sessions.markSeen(session?.id ?? "", 1);
        if (end !== undefined) yield end;
      })();
    });
    const bot = createBot();
    telegram.sendText(owner, "One");
    await settle(bot, () => telegram.sentTexts().includes("First answer."));
    telegram.sendText(owner, "Two");
    await settle(bot, () => telegram.sentTexts().includes("Second answer."));
    const answer = telegram.callsTo("sendMessage").find((call) => call.params["text"] === "Second answer.");
    expect(answer?.params["disable_notification"]).toBeUndefined();
  });

  test("a quiet block stays quiet when Telegram refuses its HTML (lesson 58)", async () => {
    createEva((request) => {
      const [, end] = FakeEngine.answer(request, "done");
      return [
        { kind: "text", text: "Let me look.", messageId: "m1" },
        readNote,
        { kind: "text", text: "Done.", messageId: "m2" },
        ...(end === undefined ? [] : [end]),
      ];
    });
    const bot = createBot();
    telegram.failNext("sendMessage", 400, "Bad Request: can't parse entities");
    telegram.sendText(owner, "Look");
    await settle(bot, () => telegram.sentTexts().includes("Done."));
    const plain = telegram
      .callsTo("sendMessage")
      .find((call) => call.params["text"] === "Let me look." && call.params["parse_mode"] === undefined);
    expect(plain?.params["disable_notification"]).toBe(true);
  });

  test("a failed turn says so after the blocks it already sent", async () => {
    createEva(() => [
      { kind: "text", text: "Working on it.", messageId: "m1" },
      { kind: "turn_failed", reason: "boom" },
    ]);
    const bot = createBot();
    telegram.sendText(owner, "Try");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("boom")));
    const texts = telegram.sentTexts();
    expect(texts.indexOf("Working on it.")).toBeLessThan(texts.indexOf("The turn failed: boom"));
  });

  test("a notice, such as an MCP server that did not start, comes before the answer", async () => {
    const notice = 'Eva could not start the MCP server "google": spawn_uvx *ENOENT*';
    createEva((request) => [{ kind: "notice", text: notice }, ...FakeEngine.answer(request, "No calendar today.")]);
    const bot = createBot();
    telegram.sendText(owner, "What is on my calendar?");
    await settle(bot, () => telegram.sentTexts().includes("No calendar today."));
    const texts = telegram.sentTexts();
    expect(texts.indexOf(notice)).toBeGreaterThan(-1);
    expect(texts.indexOf(notice)).toBeLessThan(texts.indexOf("No calendar today."));
    // Only the block that ends the turn rings the phone (issue #40).
    const sent = telegram.callsTo("sendMessage").find((call) => call.params["text"] === notice);
    expect(sent?.params["disable_notification"]).toBe(true);
  });

  test("a second message continues the same chat", async () => {
    const bot = createBot();
    telegram.sendText(owner, "one");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    telegram.sendText(owner, "two");
    await settle(bot, () => telegram.sentTexts().length >= 2);
    expect(eva.sessions.list()).toHaveLength(1);
    expect(engine.requests[1]?.history.kind).toBe("continue");
  });

  test("a thread id without is_topic_message is the main chat (lesson 60)", async () => {
    const bot = createBot();
    telegram.calls.length = 0;
    telegram.sendText(owner, "hello");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.callsTo("sendMessage")[0]?.params["message_thread_id"]).toBeUndefined();
  });

  test("an answer that Telegram cannot parse is sent again as plain text (lesson 58)", async () => {
    const bot = createBot();
    telegram.failNext("sendMessage", 400, "Bad Request: can't parse entities");
    telegram.sendText(owner, "hello");
    await settle(bot, () => telegram.callsTo("sendMessage").length >= 2);
    expect(telegram.callsTo("sendMessage")[1]?.params["parse_mode"]).toBeUndefined();
  });

  test("an answer that Telegram refuses with another 400 goes again as plain text, so it is not lost", async () => {
    createEva((request) => FakeEngine.answer(request, "**Done**"));
    const bot = createBot();
    telegram.failNext("sendMessage", 400, "Bad Request: message is too long");
    telegram.sendText(owner, "hello");
    await settle(bot, () => telegram.callsTo("sendMessage").length >= 2);
    expect(telegram.sentTexts().filter((text) => text.includes("Done"))).toEqual(["<b>Done</b>", "**Done**"]);
    expect(telegram.callsTo("sendMessage")[1]?.params["parse_mode"]).toBeUndefined();
  });

  test("a message refused with 429 waits the whole time Telegram asks for, then goes again", async () => {
    const bot = createBot();
    telegram.failNext("sendMessage", 429, "Too Many Requests: retry after 90", 1, 90);
    telegram.sendText(owner, "/help");
    await settle(bot, () => telegram.callsTo("sendMessage").length >= 2);
    expect(sleeps).toEqual([90_000]);
    expect(telegram.sentTexts()[1]).toBe(telegram.sentTexts()[0]);
  });

  test("the retries of one message wait two minutes at most in all, so the poll loop goes on", async () => {
    const bot = createBot();
    telegram.failNext("sendMessage", 429, "Too Many Requests: retry after 100", 3, 100);
    telegram.sendText(owner, "/help");
    await settle(bot, () => logs.some((log) => log.message.includes("Telegram call failed")));
    expect(sleeps.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(120_000);
    expect(sleeps).toEqual([100_000]);
  });

  test("a call that only logs its failure waits 30 seconds at most, so a button answer never comes late", async () => {
    const bot = createBot();
    telegram.failNext("answerCallbackQuery", 429, "Too Many Requests: retry after 60", 1, 60);
    telegram.pressButton(owner, "x:unknown");
    await settle(bot, () => logs.some((log) => log.message.includes("Telegram call failed")));
    expect(sleeps).toEqual([]);
  });

  test("a message refused with a 429 wait past two minutes gives up at once, since an early retry only fails", async () => {
    const bot = createBot();
    telegram.failNext("sendMessage", 429, "Too Many Requests: retry after 600", 1, 600);
    telegram.sendText(owner, "/help");
    await settle(bot, () => logs.some((log) => log.message.includes("Telegram call failed")));
    expect(sleeps).toEqual([]);
    expect(telegram.callsTo("sendMessage")).toHaveLength(1);
  });

  test("a message gives up after three retries", async () => {
    const bot = createBot();
    telegram.failNext("sendMessage", 429, "Too Many Requests", 10, 2);
    telegram.sendText(owner, "/help");
    await settle(bot, () => telegram.callsTo("sendMessage").length >= 4);
    telegram.sendText(owner, "/help");
    await settle(bot, () => telegram.callsTo("sendMessage").length >= 8);
    expect(sleeps.slice(0, 3)).toEqual([2_000, 2_000, 2_000]);
    expect(logs.some((log) => log.message.includes("Telegram call failed"))).toBe(true);
  });

  test("a message that hits a network error goes again after a short wait", async () => {
    const http = new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl });
    let failures = 2;
    const flaky: TelegramApi = {
      call: <Result>(method: string, params?: Readonly<Record<string, unknown>>): Promise<Result> => {
        if (method === "sendMessage" && failures > 0) {
          failures -= 1;
          return Promise.reject(new TelegramError(method, 0, "TypeError"));
        }
        return http.call<Result>(method, params);
      },
      upload: (method, params, file) => http.upload(method, params, file),
      download: (filePath) => http.download(filePath),
    };
    const bot = createBot(owner, { api: flaky });
    telegram.sendText(owner, "/help");
    await settle(bot, () => telegram.callsTo("sendMessage").length >= 1);
    expect(sleeps).toEqual([1_000, 2_000]);
  });

  test("a long answer is split into messages under Telegram's limit", async () => {
    createEva((request) =>
      FakeEngine.answer(
        request,
        Array.from({ length: 120 }, (_, index) => `line ${String(index)} ${"z".repeat(60)}`).join("\n"),
      ),
    );
    const bot = createBot();
    telegram.sendText(owner, "long please");
    await settle(bot, () => telegram.callsTo("sendMessage").length >= 2);
    for (const text of telegram.sentTexts()) expect(text.length).toBeLessThanOrEqual(4096);
  });

  test("an update is handled once: the offset moves on and is kept on disk", async () => {
    const bot = createBot();
    // /help answers at once. /status first runs each tool for its version, which took over 5 seconds on Windows CI.
    telegram.sendText(owner, "/help");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    await bot.pollOnce();
    await bot.pollOnce();
    expect(telegram.sentTexts()).toHaveLength(1);
    const restarted = createBot();
    await restarted.pollOnce();
    expect(telegram.sentTexts()).toHaveLength(1);
  });
});
