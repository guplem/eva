/** A topic that the person deleted or closed: its chat moves to the main chat, and nothing is lost. */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { GoneTopics } from "../../../../src/frontends/telegram/telegram-gone-topics.ts";
import { loadBotState, type BotState } from "../../../../src/frontends/telegram/telegram-state.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import {
  createBot,
  eva,
  home,
  owner,
  settle,
  startEvaWithoutModelCalls,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

const goneLine = "is gone, so its messages come here.";

describe("GoneTopics", () => {
  function topics(state: BotState, busy: readonly string[] = []): GoneTopics {
    return new GoneTopics({
      state,
      saveState: () => undefined,
      isBusy: (sessionId) => busy.includes(sessionId),
      titleOf: (sessionId) => (sessionId === "s1" ? "Plan" : null),
    });
  }

  test("moves the chat to the main chat, and names it once", () => {
    const state: BotState = {
      offset: 0,
      topics: {
        "1:main": { sessionId: "s0", openedByEva: false, renamed: true },
        "1:7": { sessionId: "s1", openedByEva: true, renamed: true },
      },
      scheduleTopics: {},
    };
    const gone = topics(state);
    expect(gone.forget(1, 7)).toBe(`The topic of “Plan” ${goneLine}`);
    expect(gone.forget(1, 7)).toBeNull();
    expect(state.topics).toEqual({ "1:main": { sessionId: "s1", openedByEva: false, renamed: true } });
  });

  test("keeps the main chat while it runs a turn", () => {
    const state: BotState = {
      offset: 0,
      topics: {
        "1:main": { sessionId: "s0", openedByEva: false, renamed: true },
        "1:7": { sessionId: "s1", openedByEva: true, renamed: true },
      },
      scheduleTopics: {},
    };
    topics(state, ["s0"]).forget(1, 7);
    expect(state.topics["1:main"]?.sessionId).toBe("s0");
    expect(state.topics["1:7"]?.sessionId).toBe("s1");
  });

  test("forgets a schedule's topic, so its next firing opens a new one", () => {
    const state: BotState = {
      offset: 0,
      topics: { "1:7": { sessionId: "s2", openedByEva: true, renamed: true } },
      scheduleTopics: { daily: 7 },
    };
    expect(topics(state).forget(1, 7)).toBe(`A topic of this chat ${goneLine}`);
    expect(state).toEqual({ offset: 0, topics: {}, scheduleTopics: {} });
  });
});

describe("the bot", () => {
  useTelegramTestbed();

  /** The texts that reached the main chat. */
  function mainTexts(): string[] {
    return telegram
      .callsTo("sendMessage")
      .filter((call) => call.result !== undefined && call.params["message_thread_id"] === undefined)
      .map((call) => String(call.params["text"]));
  }

  test("an approval reaches the main chat, and its buttons work there", async () => {
    startEvaWithoutModelCalls(async function* (request) {
      const answer = await request.requestApproval({ requestId: "", toolName: "Bash", summary: "git push" });
      yield* FakeEngine.answer(request, `answer: ${answer}`);
    });
    const bot = createBot();
    telegram.sendText(owner, "push", 900);
    telegram.deleteTopicByPerson(900);
    await settle(
      bot,
      () => eva.sessions.pendingApprovals().length > 0 && mainTexts().some((text) => text.includes("git push")),
    );
    expect(mainTexts()[0]).toContain(goneLine);
    const card = telegram
      .callsTo("sendMessage")
      .find((call) => String(call.params["text"]).includes("git push") && call.result !== undefined);
    const allow = /"callback_data":"([^"]*:allow)"/.exec(JSON.stringify(card?.params["reply_markup"]))?.[1] ?? "";
    expect(allow).not.toBe("");
    telegram.pressButton(owner, allow);
    await settle(bot, () => mainTexts().includes("answer: allow"));
    expect(mainTexts().filter((text) => text.includes(goneLine))).toHaveLength(1);
  });

  test("an answer reaches the main chat, and the chat goes on there", async () => {
    startEvaWithoutModelCalls();
    const bot = createBot();
    telegram.sendText(owner, "hello", 900);
    telegram.deleteTopicByPerson(900);
    await settle(bot, () => mainTexts().includes("answer 1"));
    expect(mainTexts().filter((text) => text.includes(goneLine))).toHaveLength(1);
    const session = eva.sessions.list()[0]?.id;
    expect(loadBotState(join(home, "state", "telegram.json")).topics[`${String(owner)}:main`]?.sessionId).toBe(session);
    await eva.idle();
    telegram.sendText(owner, "more");
    await settle(bot, () => mainTexts().includes("answer 2"));
    expect(eva.sessions.list()).toHaveLength(1);
  });

  test("a question reaches the main chat with its buttons", async () => {
    startEvaWithoutModelCalls(async function* (request) {
      await request.askQuestions("AskUserQuestion", [
        {
          question: "Which one?",
          header: "",
          options: [
            { label: "A", description: "" },
            { label: "B", description: "" },
          ],
          multiSelect: false,
        },
      ]);
      yield* FakeEngine.answer(request, "ok");
    });
    const bot = createBot();
    telegram.sendText(owner, "ask", 900);
    telegram.deleteTopicByPerson(900);
    await settle(bot, () => mainTexts().some((text) => text.includes("Which one?")));
    const question = telegram
      .callsTo("sendMessage")
      .find((call) => String(call.params["text"]).includes("Which one?") && call.result !== undefined);
    expect(question?.params["reply_markup"]).toBeDefined();
    for (const approval of eva.sessions.pendingApprovals()) eva.sessions.answerApproval(approval.requestId, "deny");
  });
});
