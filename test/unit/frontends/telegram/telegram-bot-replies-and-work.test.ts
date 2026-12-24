import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { commands as botCommands } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import type { EngineEventPayload } from "../../../../src/shared/events.ts";
import type { FakeTelegram } from "../../../support/fake-telegram.ts";
import {
  owner,
  sandbox,
  telegram,
  engine,
  eva,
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

describe("suggested replies (#1128)", () => {
  const question = "Shall I go on?\n[[reply: Yes, go on]]\n[[reply: No]]";
  const gone = "This reply is no longer available.";

  function offers(): ReturnType<FakeTelegram["callsTo"]> {
    return telegram.callsTo("sendMessage").filter((call) => call.params["text"] === "Suggested replies:");
  }

  function buttonsOf(call: ReturnType<FakeTelegram["callsTo"]>[number] | undefined): string[] {
    const markup = call?.params["reply_markup"] as { inline_keyboard: { callback_data: string }[][] } | undefined;
    return (markup?.inline_keyboard ?? []).flat().map((button) => button.callback_data);
  }

  function notes(): unknown[] {
    return telegram.callsTo("answerCallbackQuery").map((call) => call.params["text"]);
  }

  /** The first turn asks the question, and each later turn answers with its own text. */
  function askFirst(later: string): void {
    createEva((request) => FakeEngine.answer(request, engine.requests.length === 1 ? question : later));
  }

  test("the turn end goes: the answer, the page line, the file offers, then the replies nearest the message box", async () => {
    sandbox.write(join(sandbox.root, "vault"), "Methods/Plan.md", "# Plan\n");
    createEva((request) =>
      FakeEngine.answer(
        request,
        "A chart. Want the plan?\n[[show: .eva/scratch/chart.html]]\n[[offer: Methods/Plan.md]]\n[[reply: Yes]]",
      ),
    );
    const bot = createBot();
    telegram.sendText(owner, "draw it");
    await settle(bot, () => offers().length === 1);
    const texts = telegram.sentTexts();
    expect(
      [
        "A chart. Want the plan?",
        "This answer has a page. Open it in Eva's web app.",
        "Files you can open:",
        "Suggested replies:",
      ].map((text) => texts.indexOf(text)),
    ).toEqual([0, 1, 2, 3]);
  });

  test("an answer that suggests replies gets a button for each, and a press sends the reply as a message", async () => {
    askFirst("Going on.");
    const bot = createBot();
    telegram.sendText(owner, "plan the trip");
    await settle(bot, () => offers().length === 1);
    const texts = telegram.sentTexts();
    expect(texts.indexOf("Shall I go on?")).toBeLessThan(texts.indexOf("Suggested replies:"));
    expect(texts.join("\n")).not.toContain("[[reply");
    const offer = offers()[0];
    // The answer already rang the phone.
    expect(offer?.params["disable_notification"]).toBe(true);
    const markup = offer?.params["reply_markup"] as { inline_keyboard: { text: string }[][] };
    expect(markup.inline_keyboard.map((row) => row.map((button) => button.text))).toEqual([["Yes, go on"], ["No"]]);
    const [yes] = buttonsOf(offer);
    expect(yes).toMatch(/^p:[0-9a-f]{32}$/);

    telegram.pressButton(owner, yes ?? "");
    await settle(bot, () => telegram.sentTexts().includes("Going on."));
    expect(engine.requests[1]?.prompt).toContain("Yes, go on");
    // The bot never echoes a message that came from Telegram, so the edit shows the reply in the topic.
    expect(telegram.callsTo("editMessageText").map((call) => call.params)).toEqual([
      {
        chat_id: owner,
        message_id: (offer?.result as { message_id: number }).message_id,
        text: "You replied: Yes, go on",
      },
    ]);
    expect(notes()).toEqual([undefined]);
    expect(offers()).toHaveLength(1);
    expect(telegram.callsTo("deleteMessage")).toEqual([]);
  });

  test("a typed message instead takes the buttons away, and an old button then starts no turn", async () => {
    askFirst("Fine.");
    const bot = createBot();
    telegram.sendText(owner, "plan the trip");
    await settle(bot, () => offers().length === 1);
    const offerId = (offers()[0]?.result as { message_id: number }).message_id;
    telegram.sendText(owner, "something else");
    await settle(bot, () => telegram.sentTexts().includes("Fine.") && telegram.callsTo("deleteMessage").length === 1);
    expect(telegram.callsTo("deleteMessage")[0]?.params).toEqual({ chat_id: owner, message_id: offerId });

    telegram.pressButton(owner, buttonsOf(offers()[0])[0] ?? "");
    await settle(bot, () => notes().includes(gone));
    await eva.idle();
    expect(engine.requests).toHaveLength(2);
    expect(telegram.callsTo("editMessageText")).toEqual([]);
  });

  test("two fast presses send one reply, and the second press says so", async () => {
    askFirst("Going on.");
    const bot = createBot();
    telegram.sendText(owner, "plan the trip");
    await settle(bot, () => offers().length === 1);
    const [yes, no] = buttonsOf(offers()[0]);
    telegram.pressButton(owner, yes ?? "");
    telegram.pressButton(owner, no ?? "");
    await settle(bot, () => telegram.sentTexts().includes("Going on.") && notes().includes(gone));
    await eva.idle();
    expect(engine.requests).toHaveLength(2);
    expect(telegram.callsTo("editMessageText")).toHaveLength(1);
  });

  test("a press after a restart, or in another topic, starts no turn", async () => {
    askFirst("Going on.");
    const first = createBot();
    telegram.sendText(owner, "plan the trip");
    await settle(first, () => offers().length === 1);
    const [yes] = buttonsOf(offers()[0]);
    // A forged press from another topic finds no offer there.
    telegram.pressButton(owner, yes ?? "", 700);
    await settle(first, () => notes().includes(gone));
    await first.stop();

    const second = createBot();
    telegram.pressButton(owner, yes ?? "");
    await settle(second, () => notes().filter((note) => note === gone).length === 2);
    await eva.idle();
    expect(engine.requests).toHaveLength(1);
  });

  test("a stranger's press does nothing, and the offer stays", async () => {
    askFirst("Going on.");
    const bot = createBot(owner, { allowedUserId: owner });
    telegram.sendText(owner, "plan the trip");
    await settle(bot, () => offers().length === 1);
    const [yes] = buttonsOf(offers()[0]);
    telegram.pressButton(owner, yes ?? "", undefined, 777);
    await settle(bot, () => notes().length === 1);
    expect(notes()).toEqual([undefined]);
    telegram.pressButton(owner, yes ?? "");
    await settle(bot, () => telegram.sentTexts().includes("Going on."));
  });

  test("an answer with no suggestion, and a failed turn, show no buttons", async () => {
    createEva((request) =>
      engine.requests.length === 1
        ? FakeEngine.answer(request, "Done.")
        : [
            { kind: "text", text: question, messageId: "m2" },
            { kind: "turn_failed", reason: "end" },
          ],
    );
    const bot = createBot();
    telegram.sendText(owner, "first");
    await settle(bot, () => telegram.sentTexts().includes("Done."));
    telegram.sendText(owner, "second");
    await settle(bot, () => telegram.sentTexts().includes("The turn failed: end"));
    await eva.idle();
    expect(offers()).toEqual([]);
  });

  test("a press on a reply that Eva refuses says so, and never claims the reply", async () => {
    askFirst("Going on.");
    const bot = createBot();
    telegram.sendText(owner, "plan the trip");
    await settle(bot, () => offers().length === 1);
    await eva.idle();
    eva.sessions.close(eva.sessions.list()[0]!.id);
    telegram.pressButton(owner, buttonsOf(offers()[0])[0] ?? "");
    await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
    expect(telegram.callsTo("editMessageText")[0]?.params["text"]).toBe("Not sent: Yes, go on");
    await eva.idle();
    expect(engine.requests).toHaveLength(1);
  });

  test("a turn that starts while the topic of its chat opens ends the offer of the turn before", async () => {
    let releaseFirst: () => void = () => undefined;
    const first = new Promise<void>((resolve) => (releaseFirst = resolve));
    let releaseSecond: () => void = () => undefined;
    const second = new Promise<void>((resolve) => (releaseSecond = resolve));
    createEva(async function* (request) {
      const count = engine.requests.length;
      await (count === 1 ? first : second);
      yield* FakeEngine.answer(request, count === 1 ? question : "Second.");
    });
    const session = eva.chats.createAssistant({ source: "web" });
    void eva.sessions.send(session.id, "one", "api");
    const bot = createBot();
    await settle(bot, () => engine.requests.length === 1);
    void eva.sessions.send(session.id, "two", "api");
    // A slow Telegram keeps the topic opening while turn 1 ends and turn 2 starts.
    telegram.sendDelayMs = 300;
    telegram.pressButton(owner, `o:${session.id}`);
    const pressed = bot.pollOnce();
    while (telegram.callsTo("createForumTopic").length === 0) await Bun.sleep(5);
    releaseFirst();
    while (engine.requests.length < 2) await Bun.sleep(5);
    telegram.sendDelayMs = 0;
    await pressed;
    await settle(bot, () => telegram.sentTexts().includes("Shall I go on?"));
    for (let round = 0; round < 10; round += 1) await bot.pollOnce();
    // The offer of turn 1 never goes, or goes away again, and its button starts nothing.
    const offer = offers()[0];
    const offerId = (offer?.result as { message_id: number } | undefined)?.message_id;
    if (offerId !== undefined)
      expect(telegram.callsTo("deleteMessage").map((call) => call.params["message_id"])).toContain(offerId);
    telegram.pressButton(owner, buttonsOf(offer)[0] ?? "p:none");
    await settle(bot, () => notes().includes(gone));
    expect(engine.requests).toHaveLength(2);
    releaseSecond();
    await settle(bot, () => telegram.sentTexts().includes("Second."));
  });

  test("a chat whose topic opens during its turn gets its buttons at the turn end", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let firstBlock: () => void = () => undefined;
    const firstBlockSent = new Promise<void>((resolve) => (firstBlock = resolve));
    createEva(async function* (request) {
      const [, end] = FakeEngine.answer(request, "done");
      yield { kind: "text" as const, text: "Part one.", messageId: "m1" };
      firstBlock();
      await held;
      yield { kind: "text" as const, text: `Part two. ${question}`, messageId: "m2" };
      if (end !== undefined) yield end;
    });
    const session = eva.chats.createAssistant({ source: "web" });
    void eva.sessions.send(session.id, "long work", "api");
    const bot = createBot();
    await firstBlockSent;
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    telegram.pressButton(owner, `o:${session.id}`);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("The main chat now continues")));
    release();
    await settle(bot, () => offers().length === 1);
    expect(buttonsOf(offers()[0])).toHaveLength(2);
  });
});

describe("Eva's work (lessons 70, 126)", () => {
  const vault = (): string => join(sandbox.root, "vault");

  /** Writes a Thing of Eva. A Thing with no dates is due at the first round. */
  function writeWork(id: string, header = "", body = ""): void {
    sandbox.write(
      vault(),
      `.eva/Things/${id}.thing.md`,
      `---\nid: ${id}\nname: ${id}\nmodel: haiku\n${header}---\n\n${body}\n`,
    );
  }
  const morning = (): void => {
    writeWork("Morning", "text: Drink water.\n", "Plan my day.");
  };

  test("a run opens its topic and fires there in a fresh chat (#855)", async () => {
    morning();
    createEva((request) => FakeEngine.answer(request, "Your day: rest."));
    const bot = createBot();
    expect(telegram.callsTo("createForumTopic")).toEqual([]);
    eva.startBackgroundWork();
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Your day")));
    expect(telegram.callsTo("createForumTopic")[0]?.params).toMatchObject({ name: "Morning" });
    const answer = telegram.callsTo("sendMessage").find((call) => String(call.params["text"]).includes("Your day"));
    expect(answer?.params["message_thread_id"]).toBe(500);
    expect(telegram.sentTexts()).toContain("Drink water.");
    // The topic shows the answer of a prompt, not the prompt.
    expect(telegram.sentTexts()).not.toContain("Message: Plan my day.");
    expect(telegram.callsTo("createForumTopic")).toHaveLength(1);
    expect(eva.sessions.list()[0]).toMatchObject({ title: "Morning", source: "schedule" });

    // The topic holds every run of the Thing, so a rename of one run keeps the topic's name.
    eva.sessions.rename(eva.sessions.list()[0]!.id, "Tuesday plan");
    await bot.pollOnce();
    expect(telegram.callsTo("editForumTopic")).toEqual([]);
  });

  test("a run shows typing, never a live preview: a quiet run sends no message that removes one", async () => {
    morning();
    createEva((request) => FakeEngine.answer(request, "[[quiet]]"));
    const bot = createBot(owner, { classicMessages: () => false });
    eva.startBackgroundWork();
    await settle(bot, () => telegram.callsTo("sendChatAction").length > 0);
    await eva.idle();
    await bot.pollOnce();
    expect(telegram.drafts()).toEqual([]);
  });

  test("a run shows no suggested replies (#1128)", async () => {
    morning();
    createEva((request) => FakeEngine.answer(request, "Your day: rest. Go out?\n[[reply: Yes]]"));
    const bot = createBot();
    eva.startBackgroundWork();
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Your day")));
    await eva.idle();
    expect(telegram.sentTexts()).not.toContain("Suggested replies:");
    expect(telegram.sentTexts().join("\n")).not.toContain("[[reply");
  });

  test("a quiet run sends nothing to its topic, and a [[done]] run sends its answer without the marker (#687)", async () => {
    writeWork("Done", "", "Any reply?");
    createEva((request) => FakeEngine.answer(request, "She replied.\n[[done]]"));
    const bot = createBot();
    eva.startBackgroundWork();
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("She replied")));
    await eva.idle();
    expect(telegram.sentTexts()).toEqual(["She replied."]);
  });

  test("a quiet run sends nothing", async () => {
    writeWork("Reply", "", "Any reply?");
    createEva((request) => FakeEngine.answer(request, "[[quiet]]"));
    const bot = createBot();
    eva.startBackgroundWork();
    // Eva counts as idle until the run starts, so wait for the run first.
    await settle(bot, () => engine.requests.length === 1);
    await eva.idle();
    expect(telegram.sentTexts()).toEqual([]);
  });

  test("a run with a page sends the page line, and no file (#1129)", async () => {
    writeWork("Chart", "", "Draw the week.");
    createEva((request) => FakeEngine.answer(request, "The week.\n[[show: .eva/scratch/week.html]]"));
    const bot = createBot();
    eva.startBackgroundWork();
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("This answer has a page.")));
    await eva.idle();
    expect(telegram.sentTexts()).toEqual(["The week.", "This answer has a page. Open it in Eva's web app."]);
    expect(telegram.callsTo("sendDocument")).toEqual([]);
  });

  test("text before a tool call in a quiet run never reaches the topic (#687)", async () => {
    writeWork("Reply", "", "Any reply?");
    createEva((request): EngineEventPayload[] => {
      const [, finished] = FakeEngine.answer(request, "[[quiet]]");
      return [
        { kind: "text", text: "I check Gmail now.", messageId: "m1" },
        { kind: "tool_started", toolUseId: "t1", name: "search", category: "tool", summary: "Gmail" },
        { kind: "tool_finished", toolUseId: "t1", isError: false },
        { kind: "text", text: "[[quiet]]", messageId: "m2" },
        ...(finished === undefined ? [] : [finished]),
      ];
    });
    const bot = createBot();
    eva.startBackgroundWork();
    await settle(bot, () => engine.requests.length === 1);
    await eva.idle();
    await settle(bot, () => eva.sessions.list().length === 0);
    await bot.pollOnce();
    expect(telegram.sentTexts()).toEqual([]);
  });

  test("a deleted run chat leaves the Thing's topic, with the earlier runs in it", async () => {
    morning();
    createEva((request) => FakeEngine.answer(request, "Your day: rest."));
    const bot = createBot();
    eva.startBackgroundWork();
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Your day")));
    await eva.idle();
    eva.sessions.delete(eva.sessions.list()[0]!.id);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("This chat was deleted")));
    expect(telegram.callsTo("deleteForumTopic")).toEqual([]);
  });

  test("/delete in the topic of a Thing deletes the run's chat and keeps the topic", async () => {
    morning();
    createEva((request) => FakeEngine.answer(request, "Your day: rest."));
    const bot = createBot();
    eva.startBackgroundWork();
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Your day")));
    await eva.idle();
    telegram.sendText(owner, "/delete", 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("keeps the earlier firings")));
    telegram.pressButton(owner, `d:${eva.sessions.list()[0]!.id}`, 500);
    await settle(bot, () => eva.sessions.list().length === 0);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Deleted.")));
    expect(telegram.callsTo("deleteForumTopic")).toEqual([]);
  });

  test("a Thing with a file and no prompt sends its file", async () => {
    sandbox.write(vault(), "Methods/List.md", "- milk\n");
    writeWork("List", "file: Methods/List.md\n");
    const bot = createBot();
    eva.startBackgroundWork();
    await settle(bot, () => telegram.callsTo("sendDocument").length === 1);
  });

  test("when Telegram refuses a topic, the run goes to the main chat", async () => {
    writeWork("Water", "text: Drink water.\n");
    const bot = createBot();
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    eva.startBackgroundWork();
    await settle(bot, () => telegram.sentTexts().includes("Drink water."));
    expect(telegram.callsTo("sendMessage").at(-1)?.params).toMatchObject({ text: "Drink water." });
    expect(telegram.callsTo("sendMessage").at(-1)?.params["message_thread_id"]).toBeUndefined();
  });

  test("nothing goes out before pairing", async () => {
    writeWork("Water", "text: Drink water.\n");
    const bot = createBot(null);
    eva.startBackgroundWork();
    const thing = (): string => readFileSync(join(vault(), ".eva/Things/Water.thing.md"), "utf-8");
    await settle(bot, () => thing().includes("completionDates"));
    await eva.idle();
    expect(telegram.sentTexts()).toEqual([]);
  });

  test("/evawork lists them with a remove button, and /schedules still answers", async () => {
    writeWork("Morning", "", "Plan my day.");
    writeWork("Evening", "enabled: false\n", "Plan the night.");
    sandbox.write(vault(), ".eva/Things/Bad.thing.md", "---\nid: bad\nstartDate: not a date\n---\n\nBad.\n");
    const bot = createBot();
    telegram.sendText(owner, "/evawork");
    telegram.sendText(owner, "/schedules");
    await settle(bot, () => telegram.sentTexts().length >= 2);
    const listing = telegram.callsTo("sendMessage")[0]?.params;
    const text = String(listing?.["text"]);
    expect(text).toContain("• Morning, ");
    expect(text).toContain("• Evening, off");
    expect(text).toContain("Files of Eva's work with problems:");
    expect(text).toContain("Bad.thing.md");
    expect(text.toLowerCase()).not.toContain("schedule");
    expect(JSON.stringify(listing?.["reply_markup"])).toContain("s:Morning");
    expect(telegram.sentTexts()[1]).toBe(text);
    expect(botCommands.map((entry) => entry.command)).toContain("evawork");
    expect(botCommands.map((entry) => entry.command)).not.toContain("schedules");
  });

  test("a remove asks first, and the confirm removes the Thing", async () => {
    morning();
    const bot = createBot();
    telegram.pressButton(owner, "s:Morning");
    telegram.pressButton(owner, "s:Morning:yes");
    telegram.pressButton(owner, "s:Morning:yes");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.callsTo("editMessageText").map((call) => call.params["text"])).toEqual([
      "Remove Morning?",
      "Removed Morning. Eva erases it in 30 days.",
    ]);
    expect(JSON.stringify(telegram.callsTo("editMessageText")[0]?.params["reply_markup"])).toContain(
      '"s:Morning:yes","style":"danger"',
    );
    expect(telegram.sentTexts()).toEqual(["No work Morning exists."]);
    telegram.sendText(owner, "/evawork");
    await settle(bot, () => telegram.sentTexts().length >= 2);
    expect(telegram.sentTexts().at(-1)).toBe("No work of Eva. Ask Eva to add some.");
  });

  test("the remove button answers in the topic of its message (#1073)", async () => {
    morning();
    const bot = createBot();
    telegram.pressButton(owner, "s:evening", 42);
    await settle(bot, () => telegram.sentTexts().includes("No work evening exists."));
    expect(telegram.callsTo("sendMessage").at(-1)?.params["message_thread_id"]).toBe(42);
  });
});
