import { beforeEach, describe, expect, test } from "bun:test";
import type { TelegramBot } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import {
  owner,
  telegram,
  eva,
  explanationCalls,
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

describe("approvals and commands", () => {
  test("an approval becomes buttons, and the press answers the turn", async () => {
    const answers: string[] = [];
    createEva(async function* (request) {
      answers.push(await request.requestApproval({ requestId: "x", toolName: "Bash", summary: "gh issue create" }));
      yield* FakeEngine.answer(request, "ok");
    });
    const bot = createBot();
    telegram.sendText(owner, "open an issue");
    await settle(bot, () =>
      telegram
        .callsTo("sendMessage")
        .some((call) => JSON.stringify(call.params["reply_markup"] ?? "").includes(":allow")),
    );
    const buttons = JSON.stringify(
      telegram.callsTo("sendMessage").find((call) => call.params["reply_markup"] !== undefined)?.params["reply_markup"],
    );
    const requestId = /"a:([^:"]+):allow"/.exec(buttons)?.[1] ?? "";
    telegram.pressButton(owner, `a:${requestId}:allow`);
    await settle(bot, () => answers.length === 1);
    expect(answers).toEqual(["allow"]);
    expect(telegram.callsTo("answerCallbackQuery")[0]?.params["text"]).toBe("Allowed");
  });

  test("an approval never overtakes the answer block before it, even during a 429 wait", async () => {
    createEva(async function* (request) {
      yield { kind: "text", text: "I will push the branch.", messageId: "m1" };
      const answer = await request.requestApproval({ requestId: "", toolName: "Bash", summary: "git push" });
      yield* FakeEngine.answer(request, answer);
    });
    const bot = createBot(owner, { sleep: () => Bun.sleep(50) });
    telegram.failNext("sendMessage", 429, "Too Many Requests", 1, 1);
    telegram.sendText(owner, "push it");
    await settle(bot, () => telegram.callsTo("sendMessage").some((call) => call.params["reply_markup"] !== undefined));
    const texts = telegram.sentTexts();
    expect(texts.lastIndexOf("I will push the branch.")).toBeLessThan(
      texts.findIndex((text) => text.startsWith("Eva wants to run Bash")),
    );
    const question = telegram.callsTo("sendMessage").find((call) => call.params["reply_markup"] !== undefined);
    const requestId = /"a:([^:"]+):deny"/.exec(JSON.stringify(question?.params["reply_markup"]))?.[1] ?? "";
    telegram.pressButton(owner, `a:${requestId}:deny`);
    await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
  });

  test("an answered approval edits its message to show the answer, and drops the buttons", async () => {
    createEva(async function* (request) {
      const answer = await request.requestApproval({ requestId: "", toolName: "Bash", summary: "git push" });
      yield* FakeEngine.answer(request, answer);
    });
    const bot = createBot();
    telegram.sendText(owner, "push it");
    await settle(bot, () => telegram.callsTo("sendMessage").some((call) => call.params["reply_markup"] !== undefined));
    const question = telegram.callsTo("sendMessage").find((call) => call.params["reply_markup"] !== undefined);
    const requestId = /"a:([^:"]+):deny"/.exec(JSON.stringify(question?.params["reply_markup"]))?.[1] ?? "";
    telegram.pressButton(owner, `a:${requestId}:deny`);
    await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
    const edit = telegram.callsTo("editMessageText")[0]?.params;
    expect(edit?.["message_id"]).toBe((question?.result as { message_id: number }).message_id);
    expect(edit?.["chat_id"]).toBe(owner);
    expect(String(edit?.["text"])).toBe("Eva wants to run Bash: git push\n\nDenied");
    expect(edit?.["reply_markup"]).toBeUndefined();
    expect(telegram.callsTo("answerCallbackQuery")[0]?.params["text"]).toBe("Denied");
  });

  describe("the explanation of a request (#1338)", () => {
    async function askPush(
      explain: FakeTurnScript | null,
      summary = "git push",
    ): Promise<{ bot: TelegramBot; requestId: string }> {
      explanation = explain;
      createEva(async function* (request) {
        const answer = await request.requestApproval({
          requestId: "",
          toolName: "Bash",
          summary,
          categories: ["pushCode"],
        });
        yield* FakeEngine.answer(request, answer);
      });
      const bot = createBot();
      telegram.sendText(owner, "push it");
      await settle(bot, () =>
        telegram.callsTo("sendMessage").some((call) => call.params["reply_markup"] !== undefined),
      );
      const question = telegram.callsTo("sendMessage").find((call) => call.params["reply_markup"] !== undefined);
      expect(String(question?.params["text"])).toStartWith(`Eva wants to run Bash: ${summary.slice(0, 100)}`);
      const requestId = /"a:([^:"]+):deny"/.exec(JSON.stringify(question?.params["reply_markup"]))?.[1] ?? "";
      return { bot, requestId };
    }

    test("comes under the command in the same message, keeps the buttons, and stays after the answer", async () => {
      const { bot, requestId } = await askPush((request) => FakeEngine.answer(request, "It sends your commits."));
      await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
      const edit = telegram.callsTo("editMessageText")[0]?.params;
      const shown = "Eva wants to run Bash: git push\n\nWhat it does:\nIt sends your commits.";
      expect(String(edit?.["text"])).toBe(shown);
      expect(JSON.stringify(edit?.["reply_markup"])).toContain(`a:${requestId}:always"`);
      // The web app asks for the same request, and gets the kept answer with no new model call.
      expect(await eva.explanations.approval(requestId)).toEqual({ ok: true, text: "It sends your commits." });
      expect(explanationCalls).toBe(1);
      telegram.pressButton(owner, `a:${requestId}:deny`);
      await settle(bot, () => telegram.callsTo("editMessageText").length === 2);
      expect(String(telegram.callsTo("editMessageText")[1]?.params["text"])).toBe(`${shown}\n\nDenied`);
    });

    test("a long command gets shorter, so the explanation and the answer still fit", async () => {
      const { bot, requestId } = await askPush(
        (request) => FakeEngine.answer(request, "It prints many words."),
        `echo ${"word ".repeat(1000)}`,
      );
      await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
      const shown = String(telegram.callsTo("editMessageText")[0]?.params["text"]);
      expect(shown.length).toBeLessThanOrEqual(4096);
      expect(shown).toStartWith("Eva wants to run Bash: echo word");
      expect(shown).toEndWith("…\n\nWhat it does:\nIt prints many words.");
      telegram.pressButton(owner, `a:${requestId}:deny`);
      await settle(bot, () => telegram.callsTo("editMessageText").length === 2);
      expect(String(telegram.callsTo("editMessageText")[1]?.params["text"])).toEndWith(
        "What it does:\nIt prints many words.\n\nDenied",
      );
    });

    test("a failed explanation leaves the message as it is", async () => {
      const { bot, requestId } = await askPush(null);
      await settle(bot, () => explanationCalls === 1);
      await bot.pollOnce();
      expect(telegram.callsTo("editMessageText")).toEqual([]);
      telegram.pressButton(owner, `a:${requestId}:allow`);
      await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
      expect(String(telegram.callsTo("editMessageText")[0]?.params["text"])).toBe(
        "Eva wants to run Bash: git push\n\nAllowed",
      );
    });

    test("an answer before the explanation keeps its answered text", async () => {
      let release = (): void => undefined;
      const late = new Promise<void>((resolve) => {
        release = resolve;
      });
      let explained = false;
      const { bot, requestId } = await askPush(async function* (request) {
        await late;
        // Set first: the model call stops reading at the finish event.
        explained = true;
        yield* FakeEngine.answer(request, "It sends your commits.");
      });
      telegram.pressButton(owner, `a:${requestId}:deny`);
      await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
      release();
      await settle(bot, () => explained);
      await Bun.sleep(20);
      await bot.pollOnce();
      expect(telegram.callsTo("editMessageText").map((call) => String(call.params["text"]))).toEqual([
        "Eva wants to run Bash: git push\n\nDenied",
      ]);
    });

    test("while Do not ask again asks to confirm, Cancel brings back the explanation", async () => {
      let release = (): void => undefined;
      const late = new Promise<void>((resolve) => {
        release = resolve;
      });
      const { bot, requestId } = await askPush(async function* (request) {
        await late;
        yield* FakeEngine.answer(request, "It sends your commits.");
      });
      telegram.pressButton(owner, `a:${requestId}:always`);
      await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
      release();
      // The kept answer: the bot has it now, so a missing edit is a skipped edit.
      expect((await eva.explanations.approval(requestId)).ok).toBe(true);
      await bot.pollOnce();
      // The confirm step stays on the screen.
      expect(telegram.callsTo("editMessageText")).toHaveLength(1);
      telegram.pressButton(owner, `a:${requestId}:back`);
      await settle(bot, () => telegram.callsTo("editMessageText").length === 2);
      expect(String(telegram.callsTo("editMessageText")[1]?.params["text"])).toBe(
        "Eva wants to run Bash: git push\n\nWhat it does:\nIt sends your commits.",
      );
      telegram.pressButton(owner, `a:${requestId}:deny`);
      await settle(bot, () => telegram.callsTo("editMessageText").length === 3);
    });
  });

  describe("do not ask again", () => {
    async function askPush(
      categories: ("pushCode" | "github")[],
      answers: string[],
    ): Promise<{
      bot: TelegramBot;
      requestId: string;
      messageId: number;
    }> {
      createEva(async function* (request) {
        answers.push(
          await request.requestApproval({ requestId: "", toolName: "Bash", summary: "git push", categories }),
        );
        yield* FakeEngine.answer(request, "ok");
      });
      const bot = createBot();
      telegram.sendText(owner, "push it");
      await settle(bot, () =>
        telegram.callsTo("sendMessage").some((call) => call.params["reply_markup"] !== undefined),
      );
      const question = telegram.callsTo("sendMessage").find((call) => call.params["reply_markup"] !== undefined);
      const requestId = /"a:([^:"]+):deny"/.exec(JSON.stringify(question?.params["reply_markup"]))?.[1] ?? "";
      return { bot, requestId, messageId: (question?.result as { message_id: number }).message_id };
    }

    test("a request with categories gets a third button, and one with none keeps two", async () => {
      const answers: string[] = [];
      const { requestId } = await askPush(["pushCode"], answers);
      const question = telegram.callsTo("sendMessage").find((call) => call.params["reply_markup"] !== undefined);
      const rows = (
        question?.params["reply_markup"] as { inline_keyboard: { text: string; callback_data: string }[][] }
      ).inline_keyboard;
      expect(rows.flat().map((button) => button.text)).toEqual(["Allow", "Deny", "Do not ask again"]);
      expect(rows.flat()[2]?.callback_data).toBe(`a:${requestId}:always`);
      expect(rows.flat().every((button) => new TextEncoder().encode(button.callback_data).length <= 64)).toBe(true);
      eva.sessions.answerApproval(requestId, "deny");
    });

    test("the press asks to confirm, names each category and answers nothing; cancel restores the buttons", async () => {
      const answers: string[] = [];
      const { bot, requestId, messageId } = await askPush(["pushCode", "github"], answers);
      telegram.pressButton(owner, `a:${requestId}:always`);
      await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
      const confirm = telegram.callsTo("editMessageText")[0]?.params;
      expect(confirm?.["message_id"]).toBe(messageId);
      expect(String(confirm?.["text"])).toContain("Push code");
      expect(String(confirm?.["text"])).toContain("GitHub");
      expect(String(confirm?.["text"])).toContain("Settings > AI engines > Actions that reach other people");
      expect(JSON.stringify(confirm?.["reply_markup"])).toContain(`a:${requestId}:always-yes`);
      expect(JSON.stringify(confirm?.["reply_markup"])).toContain(`a:${requestId}:back`);
      expect(answers).toEqual([]);
      telegram.pressButton(owner, `a:${requestId}:back`);
      await settle(bot, () => telegram.callsTo("editMessageText").length === 2);
      const restored = telegram.callsTo("editMessageText")[1]?.params;
      expect(String(restored?.["text"])).toBe("Eva wants to run Bash: git push");
      expect(JSON.stringify(restored?.["reply_markup"])).toContain(`a:${requestId}:always"`);
      expect(answers).toEqual([]);
      telegram.pressButton(owner, `a:${requestId}:deny`);
      await settle(bot, () => answers.length === 1);
    });

    test("yes saves the levels, allows the request and closes the message", async () => {
      const answers: string[] = [];
      const { bot, requestId } = await askPush(["pushCode", "github"], answers);
      telegram.pressButton(owner, `a:${requestId}:always`);
      await settle(bot, () => telegram.callsTo("editMessageText").length === 1);
      telegram.pressButton(owner, `a:${requestId}:always-yes`);
      await settle(bot, () => answers.length === 1 && telegram.callsTo("editMessageText").length === 2);
      expect(answers).toEqual(["allow"]);
      const levels = eva.settings.public().config.outwardActions;
      expect(levels.pushCode).toBe("allow");
      expect(levels.github).toBe("allow");
      expect(levels.sendEmail).toBe("ask");
      expect(String(telegram.callsTo("editMessageText")[1]?.params["text"])).toBe(
        "Eva wants to run Bash: git push\n\nAllowed",
      );
      expect(telegram.callsTo("answerCallbackQuery").at(-1)?.params["text"]).toBe("Allowed");
    });

    test("yes on a request that cannot be allowed for good never says Allowed", async () => {
      const answers: string[] = [];
      const { bot, requestId } = await askPush([], answers);
      telegram.pressButton(owner, `a:${requestId}:always-yes`);
      await settle(bot, () => telegram.callsTo("answerCallbackQuery").length === 1);
      expect(telegram.callsTo("answerCallbackQuery").map((call) => call.params["text"])).not.toContain("Allowed");
      expect(answers).toEqual([]);
      telegram.pressButton(owner, `a:${requestId}:deny`);
      await settle(bot, () => answers.length === 1);
    });

    test("a press on a request with no categories does nothing", async () => {
      const answers: string[] = [];
      const { bot, requestId } = await askPush([], answers);
      telegram.pressButton(owner, `a:${requestId}:always`);
      await settle(bot, () => telegram.callsTo("answerCallbackQuery").length === 1);
      expect(telegram.callsTo("editMessageText")).toHaveLength(0);
      expect(answers).toEqual([]);
      telegram.pressButton(owner, `a:${requestId}:deny`);
      await settle(bot, () => answers.length === 1);
    });
  });
});
