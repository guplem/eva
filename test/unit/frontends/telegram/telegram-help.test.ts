import { describe, expect, test } from "bun:test";
import type { RemoteAccessControl } from "../../../../src/core/remote-access/remote-access.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import {
  createBot,
  eva,
  markupOf,
  owner,
  settle,
  startEva,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

// The bot in use: help buttons, the welcome, colors and the copy button (#1383, part C).
useTelegramTestbed();

describe("/help and /start", () => {
  test("/help shows a button for each main action, and the whole list as text", async () => {
    startEva();
    const bot = createBot();
    telegram.sendText(owner, "/help");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("/help: ")));
    expect(markupOf("/help: ")).toContain('"h:new"');
    expect(markupOf("/help: ")).toContain('"h:update"');
  });

  test("a press runs the same handler as the command, in the topic of the button", async () => {
    startEva();
    const bot = createBot();
    telegram.pressButton(owner, "h:stop", 77);
    await settle(bot, () => telegram.sentTexts().includes("Eva is not working in this chat."));
    const reply = telegram
      .callsTo("sendMessage")
      .find((call) => call.params["text"] === "Eva is not working in this chat.");
    expect(reply?.params["message_thread_id"]).toBe(77);
    expect(telegram.callsTo("answerCallbackQuery")).toHaveLength(1);
  });

  test("the welcome after the pairing has the buttons, and the paired chat gets the whole menu", async () => {
    startEva();
    const bot = createBot(owner, { allowedChatId: null });
    telegram.sendText(owner, "PAIR-1234");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Paired.")));
    expect(markupOf("Paired.")).toContain('"h:new"');
    await settle(bot, () => telegram.bot.menus.has(JSON.stringify({ type: "chat", chat_id: owner })));
  });
});

describe("colors and links", () => {
  test("a new chat opens a blue topic, with a link in the private chat once the bot's name is known", async () => {
    startEva();
    const bot = createBot();
    telegram.sendText(owner, "/new", 77);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("The new chat is in")));
    expect(telegram.callsTo("createForumTopic")[0]?.params["icon_color"]).toBe(0x6fb9f0);
    const topicId = telegram.callsTo("createForumTopic")[0]?.result as { message_thread_id: number };
    expect(telegram.sentTexts()).toContain(
      `The new chat is in the topic “New chat” (https://t.me/eva_test_bot/${String(topicId.message_thread_id)}).`,
    );
  });

  test("a request card shows Allow in green and Deny in red", async () => {
    startEva(async function* (request) {
      const answer = await request.requestApproval({ requestId: "", toolName: "Bash", summary: "git push" });
      yield* FakeEngine.answer(request, answer);
    });
    const bot = createBot();
    telegram.sendText(owner, "push");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("git push")));
    const markup = markupOf("git push");
    expect(markup).toContain('"text":"Allow","callback_data"');
    expect(markup).toMatch(/"Allow"[^}]*"style":"success"/);
    expect(markup).toMatch(/"Deny"[^}]*"style":"danger"/);
  });

  test("a question card has no reply box: an edit could not remove it, and a typed text answers anyway", async () => {
    startEva(async function* (request) {
      const outcome = await request.askQuestions("AskUserQuestion", [
        { question: "Which color?", header: "", options: [{ label: "Blue", description: "" }], multiSelect: false },
      ]);
      yield* FakeEngine.answer(request, JSON.stringify(outcome));
    });
    const bot = createBot();
    telegram.sendText(owner, "paint it");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Which color?")));
    expect(JSON.parse(markupOf("Which color?"))).not.toHaveProperty("force_reply");
  });

  test("/link gives a button that copies the address", async () => {
    const access = { url: "https://eva.example.ts.net", problem: null };
    const remoteAccess: RemoteAccessControl = {
      current: () => access,
      refresh: () => Promise.resolve(access),
      install: () => Promise.resolve(access),
      signIn: () => Promise.resolve(access),
    };
    startEva(undefined, { remoteAccess });
    const bot = createBot();
    telegram.sendText(owner, "/link");
    await settle(bot, () => telegram.sentTexts().some((text) => /(^|\s)https:\/\/eva\.example\.ts\.net/.test(text)));
    expect(markupOf("https://eva.example.ts.net")).toContain('"copy_text":{"text":"https://eva.example.ts.net"}');
    expect(eva.status().remoteAccess?.url).toBe("https://eva.example.ts.net");
  });
});
