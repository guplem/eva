import { beforeEach, describe, expect, test } from "bun:test";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import type { EngineEventPayload } from "../../../../src/shared/events.ts";
import { parseTelegramHtml } from "../../../support/fake-telegram.ts";
import { owner, telegram, engine, eva, createEva, createBot, settle, useTelegramBot } from "./telegram-bot-support.ts";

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

describe("usage limits (issue #67)", () => {
  const warning = {
    kind: "usage_limit",
    status: "warning",
    window: "five_hour",
    usedPercent: 86,
    resetsAt: "2026-10-14T12:00:00.000Z",
  } as const;

  /** The engine sends the limit after the first answer text, as the captured fixtures show. */
  function engineWith(limitOf: (prompt: string) => EngineEventPayload): FakeTurnScript {
    return async function* (request) {
      await Promise.resolve();
      const limit = limitOf(request.prompt);
      if (limit.kind === "usage_limit" && limit.status === "rejected") {
        yield limit;
        yield { kind: "turn_failed", reason: "limit" };
        return;
      }
      const [text, end] = FakeEngine.answer(request, "ok");
      yield text!;
      yield limit;
      yield end!;
    };
  }

  /** The usage line holds its time in a tag (#1383): the texts as the phone shows them. */
  function shownOf(params: Record<string, unknown>): string {
    const text = String(params["text"]);
    if (params["parse_mode"] !== "HTML") return text;
    const parsed = parseTelegramHtml(text);
    return parsed.ok ? parsed.text : text;
  }

  function shownTexts(): string[] {
    return telegram.callsTo("sendMessage").map((call) => shownOf(call.params));
  }

  function sentMessages(): { text: string; quiet: boolean }[] {
    return telegram.callsTo("sendMessage").map((call) => ({
      text: shownOf(call.params),
      quiet: call.params["disable_notification"] === true,
    }));
  }

  test("a warning comes quietly after the answer, which still rings, in the time zone and clock settings (#770)", async () => {
    createEva(engineWith(() => warning));
    eva.settings.update({ timeZone: "Asia/Tokyo", clock: "12h" });
    const bot = createBot();
    const line = "You used 86% of your 5-hour usage limit. It resets at 9:00 PM.";
    telegram.sendText(owner, "first");
    await settle(bot, () => shownTexts().includes(line));
    const sent = sentMessages();
    expect(sent.find((message) => message.text === "ok")?.quiet).toBe(false);
    expect(sent.find((message) => message.text === line)?.quiet).toBe(true);
    expect(sent.findIndex((message) => message.text === "ok")).toBeLessThan(
      sent.findIndex((message) => message.text === line),
    );
  });

  test("a warning in a chat outside Telegram leaves the warning free for the phone", async () => {
    createEva(engineWith(() => warning));
    const bot = createBot();
    const web = eva.chats.createAssistant({ source: "web" });
    await eva.sessions.send(web.id, "from the web");
    telegram.sendText(owner, "first");
    await settle(bot, () => shownTexts().includes("You used 86% of your 5-hour usage limit. It resets at 12:00."));
  });

  test("two windows in one turn give two lines", async () => {
    createEva(async function* (request) {
      await Promise.resolve();
      const [text, end] = FakeEngine.answer(request, "ok");
      yield text!;
      yield warning;
      yield { ...warning, window: "seven_day" };
      yield end!;
    });
    const bot = createBot();
    telegram.sendText(owner, "first");
    await settle(bot, () => shownTexts().some((text) => text.includes("weekly usage limit")));
    expect(shownTexts()).toContain("You used 86% of your 5-hour usage limit. It resets at 12:00.");
  });

  test("a warning shows once for each 10% step, and a refusal always shows before the failure", async () => {
    createEva(
      engineWith((prompt) =>
        prompt.endsWith("refuse")
          ? { ...warning, status: "rejected", usedPercent: 100 }
          : { ...warning, usedPercent: prompt.endsWith("more") ? 95 : 86 },
      ),
    );
    const bot = createBot();
    for (const [index, message] of ["first", "second", "more"].entries()) {
      telegram.sendText(owner, message);
      await settle(bot, () => shownTexts().filter((text) => text === "ok").length === index + 1);
    }
    telegram.sendText(owner, "refuse");
    await settle(bot, () => shownTexts().some((text) => text.startsWith("The turn failed")));
    await settle(bot, () => shownTexts().includes("You used 95% of your 5-hour usage limit. It resets at 12:00."));
    const texts = shownTexts();
    expect(texts.filter((text) => text.startsWith("You used 86%"))).toHaveLength(1);
    expect(texts.indexOf("You reached your 5-hour usage limit. It resets at 12:00.")).toBeLessThan(
      texts.findIndex((text) => text.startsWith("The turn failed")),
    );
  });
});

describe("the model's questions (#544)", () => {
  const questions = [
    {
      question: "Which format?",
      header: "Format",
      options: [
        { label: "Talk", description: "A one-to-one talk." },
        { label: "Form", description: "A form with scores." },
      ],
      multiSelect: false,
    },
    {
      question: "Which notes?",
      header: "Notes",
      options: [
        { label: "Journal", description: "" },
        { label: "Ideas", description: "" },
      ],
      multiSelect: true,
    },
  ];

  /** A turn that asks the questions and answers with what it got. */
  function askingEva(outcomes: unknown[]): void {
    createEva(async function* (request) {
      outcomes.push(await request.askQuestions("AskUserQuestion", questions));
      yield* FakeEngine.answer(request, "ok");
    });
  }

  function questionMessage(): { messageId: number; requestId: string; text: string; buttons: string } {
    const call = telegram
      .callsTo("sendMessage")
      .find((sent) => JSON.stringify(sent.params["reply_markup"] ?? "").includes('"q:'));
    const buttons = JSON.stringify(call?.params["reply_markup"] ?? "");
    return {
      messageId: (call?.result as { message_id: number } | undefined)?.message_id ?? -1,
      requestId: /"q:([^:"]+):/.exec(buttons)?.[1] ?? "",
      text: typeof call?.params["text"] === "string" ? call.params["text"] : "",
      buttons,
    };
  }

  const lastEdit = (): Record<string, unknown> | undefined => telegram.callsTo("editMessageText").at(-1)?.params;
  const editText = (): string => {
    const text = lastEdit()?.["text"];
    return typeof text === "string" ? text : "";
  };

  test("each question shows with one button per option, and the picks reach the turn", async () => {
    const outcomes: unknown[] = [];
    askingEva(outcomes);
    const bot = createBot();
    telegram.sendText(owner, "plan the review");
    await settle(bot, () => questionMessage().requestId !== "");
    const shown = questionMessage();
    expect(shown.text).toContain("Question 1 of 2");
    expect(shown.text).toContain("Which format?");
    expect(shown.text).toContain("Form: A form with scores.");
    expect(shown.buttons).toContain(`"q:${shown.requestId}:0:1"`);
    expect(shown.buttons).toContain(`"q:${shown.requestId}:skip"`);

    // A single choice answers its question at once, and the message shows the next one.
    telegram.pressButton(owner, `q:${shown.requestId}:0:1`);
    await settle(bot, () => editText().includes("Question 2 of 2"));
    // A stale button of the first question answers nothing, and says so.
    telegram.pressButton(owner, `q:${shown.requestId}:0:0`);
    await settle(bot, () =>
      telegram.callsTo("answerCallbackQuery").some((call) => call.params["text"] === "This question has moved on."),
    );
    // A multiple choice toggles, then Done answers.
    telegram.pressButton(owner, `q:${shown.requestId}:1:1`);
    await settle(bot, () => JSON.stringify(lastEdit()?.["reply_markup"] ?? "").includes("✓ Ideas"));
    telegram.pressButton(owner, `q:${shown.requestId}:1:done`);
    await settle(bot, () => outcomes.length === 1);
    expect(outcomes).toEqual([[{ selected: [1] }, { selected: [1] }]]);
    // The message keeps the answers, and loses its buttons.
    await settle(bot, () => editText().includes("Answered"));
    expect(editText()).toContain("Which format?\n  Form");
    expect(editText()).toContain("Which notes?\n  Ideas");
    expect(lastEdit()?.["reply_markup"]).toBeUndefined();
  });

  test("Done with no pick asks for one, and Skip declines", async () => {
    const outcomes: unknown[] = [];
    askingEva(outcomes);
    const bot = createBot();
    telegram.sendText(owner, "plan the review");
    await settle(bot, () => questionMessage().requestId !== "");
    const { requestId } = questionMessage();
    telegram.pressButton(owner, `q:${requestId}:0:0`);
    await settle(bot, () => editText().includes("Question 2 of 2"));
    telegram.pressButton(owner, `q:${requestId}:1:done`);
    await settle(bot, () =>
      telegram.callsTo("answerCallbackQuery").some((call) => call.params["text"] === "Pick at least one option."),
    );
    telegram.pressButton(owner, `q:${requestId}:skip`);
    await settle(bot, () => outcomes.length === 1);
    expect(outcomes).toEqual(["declined"]);
    await settle(bot, () => editText().endsWith("Skipped"));
  });

  test("a reply to the question message is an own answer", async () => {
    const outcomes: unknown[] = [];
    askingEva(outcomes);
    const bot = createBot();
    telegram.sendText(owner, "plan the review");
    await settle(bot, () => questionMessage().requestId !== "");
    const { messageId } = questionMessage();
    const replyTo = { message_id: messageId, chat: { id: owner, type: "private" } };
    telegram.sendMessageWith(owner, { text: "A short call", reply_to_message: replyTo });
    await settle(bot, () => editText().includes("Question 2 of 2"));
    telegram.sendMessageWith(owner, { text: "Both", reply_to_message: replyTo });
    await settle(bot, () => outcomes.length === 1);
    expect(outcomes).toEqual([
      [
        { selected: [], other: "A short call" },
        { selected: [], other: "Both" },
      ],
    ]);
    // The replies answered the form: neither became a message of the chat.
    expect(engine.requests).toHaveLength(1);
  });

  test("an answer from another front end closes the form with the answers", async () => {
    const outcomes: unknown[] = [];
    askingEva(outcomes);
    const bot = createBot();
    telegram.sendText(owner, "plan the review");
    await settle(bot, () => questionMessage().requestId !== "");
    const { requestId } = questionMessage();
    eva.sessions.answerApproval(requestId, "allow", [{ selected: [0] }, { selected: [0, 1] }]);
    await settle(bot, () => editText().includes("Answered"));
    expect(editText()).toContain("Which notes?\n  Journal, Ideas");
    // The form is gone: a late press answers nothing and says so.
    telegram.pressButton(owner, `q:${requestId}:0:1`);
    await settle(bot, () =>
      telegram.callsTo("answerCallbackQuery").some((call) => call.params["text"] === "This question is closed."),
    );
    expect(outcomes).toEqual([[{ selected: [0] }, { selected: [0, 1] }]]);
  });
});

describe("stop and approvals from elsewhere", () => {
  test("/stop stops the running turn of this chat, and says when nothing runs", async () => {
    createEva(async function* (request) {
      await new Promise<void>((resolve) => {
        request.signal.addEventListener("abort", () => {
          resolve();
        });
      });
      yield { kind: "turn_failed", reason: "The turn was stopped." };
    });
    const bot = createBot();
    telegram.sendText(owner, "/stop");
    await settle(bot, () => telegram.sentTexts().includes("Eva is not working in this chat."));
    telegram.sendText(owner, "work for a long time");
    await settle(bot, () => engine.requests.length === 1);
    telegram.sendText(owner, "/stop");
    await settle(bot, () => telegram.sentTexts().includes("Stopped."));
    expect(telegram.sentTexts()).toContain("Stopping.");
    expect(telegram.sentTexts().filter((text) => text.startsWith("The turn failed"))).toEqual([]);
  });

  test("a turn that fails without /stop still names the reason", async () => {
    createEva(() => [{ kind: "turn_failed", reason: "The engine is gone." }]);
    const bot = createBot();
    telegram.sendText(owner, "hello");
    await settle(bot, () => telegram.sentTexts().includes("The turn failed: The engine is gone."));
  });

  test("an approval from a web chat reaches the main chat, named after its chat", async () => {
    createEva(async function* (request) {
      const answer = await request.requestApproval({ requestId: "", toolName: "Bash", summary: "git push" });
      yield* FakeEngine.answer(request, answer);
    });
    const bot = createBot();
    const webChat = eva.chats.createAssistant({ source: "web", title: "Release notes" });
    void eva.sessions.send(webChat.id, "push");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("(in “Release notes”)")));
    const markup = JSON.stringify(telegram.callsTo("sendMessage").at(-1)?.params["reply_markup"]);
    const requestId = /"a:([^:"]+):allow"/.exec(markup)?.[1] ?? "";
    telegram.pressButton(owner, `a:${requestId}:allow`);
    await settle(bot, () => eva.sessions.get(webChat.id).turns.length === 1);
    expect(eva.sessions.get(webChat.id).turns[0]?.answerText).toBe("allow");
  });
});
