/** A topic that the person deleted or closed: its chat moves to the main chat, and nothing is lost. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramBot } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { GoneTopics } from "../../../../src/frontends/telegram/telegram-gone-topics.ts";
import { loadBotState, type BotState } from "../../../../src/frontends/telegram/telegram-state.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";
import { createGitSandbox, gitEnvironment, type GitSandbox, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";
import { testVaultKeyText } from "../../../support/vault-key.ts";

const owner = 4242;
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
  let sandbox: GitSandbox;
  let home: string;
  let telegram: FakeTelegram;
  let eva: Eva;

  function createEva(script?: FakeTurnScript): void {
    const fallback = new FakeEngine(script);
    // An approval's explanation fails, so no test sees an extra edit.
    const engine = new FakeEngine((request) =>
      request.mode === "model-call" ? [{ kind: "turn_failed", reason: "no login" }] : fallback.runTurn(request),
    );
    eva = new Eva({
      paths: homePaths(home),
      config: {
        ...defaultConfig,
        vaultPath: sandbox.root + "/vault",
        timeZone: "UTC",
        sync: { ...defaultConfig.sync, enabled: false },
        chatNames: { ...defaultConfig.chatNames, enabled: false },
      },
      secrets: {},
      engines: [engine],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date("2026-10-14T10:30:00Z"),
      basePrompt: "Base.",
      gatherMs: 5,
    });
  }

  function createBot(): TelegramBot {
    return new TelegramBot({
      api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
      eva,
      statePath: join(home, "state", "telegram.json"),
      allowedChatId: owner,
      allowedUserId: null,
      pairingCode: "PAIR-1234",
      onPaired: () => undefined,
      pollTimeoutSeconds: 0,
      // These tests check the classic messages; telegram-rich.test.ts checks the rich ones.
      classicMessages: () => true,
      typingIntervalMs: 1000,
      sleep: () => Promise.resolve(),
    });
  }

  async function settle(bot: TelegramBot, until: () => boolean): Promise<void> {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && !until()) {
      await bot.pollOnce();
      await Bun.sleep(10);
    }
    if (!until()) throw new Error("the expected Telegram call never came");
  }

  /** The texts that reached the main chat. */
  function mainTexts(): string[] {
    return telegram
      .callsTo("sendMessage")
      .filter((call) => call.result !== undefined && call.params["message_thread_id"] === undefined)
      .map((call) => String(call.params["text"]));
  }

  beforeEach(() => {
    sandbox = createGitSandbox();
    const vault = sandbox.clone("vault");
    sandbox.write(vault, ".eva/assistant.md", "# You are Eva\n");
    sandbox.write(vault, ".eva/vault-key.json", testVaultKeyText);
    sandbox.write(vault, "Projects/.gitkeep", "");
    sandbox.write(vault, "Life/About me.md", "---\nname: Alex\n---\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "eva");
    sandbox.git(vault, "push", "-q", "origin", "main");
    home = mkdtempSync(join(tmpdir(), "eva-tg-gone-"));
    telegram = new FakeTelegram();
  }, gitHookTimeoutMs);
  afterEach(async () => {
    await eva.idle();
    eva.stop();
    telegram.stop();
    sandbox.dispose();
    rmSync(home, { recursive: true, force: true });
  }, gitHookTimeoutMs);

  test("an approval reaches the main chat, and its buttons work there", async () => {
    createEva(async function* (request) {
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
    createEva();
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
    createEva(async function* (request) {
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
