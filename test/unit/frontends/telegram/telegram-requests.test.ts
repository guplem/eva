import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramBot } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";
import { createGitSandbox, gitEnvironment, type GitSandbox, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";
import { testVaultKeyText } from "../../../support/vault-key.ts";

// Permission requests and questions in Telegram: closed buttons, long requests, a stop, a restart and /status.
const owner = 4242;
let sandbox: GitSandbox;
let home: string;
let telegram: FakeTelegram;
let eva: Eva;

function createEva(script?: FakeTurnScript): void {
  const fallback = new FakeEngine(script);
  // A model call (an approval's explanation) fails, so no test sees an extra edit.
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
    typingIntervalMs: 1000,
    sleep: () => Promise.resolve(),
  });
}

async function settle(bot: TelegramBot, until: () => boolean, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline && !until()) {
    await bot.pollOnce();
    await Bun.sleep(10);
  }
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
  home = mkdtempSync(join(tmpdir(), "eva-tg-requests-"));
  telegram = new FakeTelegram();
}, gitHookTimeoutMs);
afterEach(async () => {
  await eva.idle();
  eva.stop();
  telegram.stop();
  sandbox.dispose();
  rmSync(home, { recursive: true, force: true });
}, gitHookTimeoutMs);

const cards = (): ReturnType<FakeTelegram["callsTo"]> =>
  telegram
    .callsTo("sendMessage")
    .filter((sent) => /"[aq]:[^"]+"/.test(JSON.stringify(sent.params["reply_markup"] ?? "")));

const approvalId = (): string =>
  /"a:([^:"]+):allow"/.exec(JSON.stringify(cards()[0]?.params["reply_markup"] ?? ""))?.[1] ?? "";

const requestProblem = (): string | undefined =>
  eva.status().problems.find((problem) => problem.includes("did not show a request"));

const editTexts = (): string[] => telegram.callsTo("editMessageText").map((call) => String(call.params["text"]));

function askingEva(summary = "git push", toolName = "Bash"): void {
  createEva(async function* (request) {
    const answer = await request.requestApproval({ requestId: "", toolName, summary });
    if (request.signal.aborted) {
      yield { kind: "turn_failed", reason: "stopped" } as const;
      return;
    }
    yield* FakeEngine.answer(request, answer);
  });
}

/** A turn that asks the questions, then answers with the outcome. */
function askingQuestions(...questions: string[]): void {
  createEva(async function* (request) {
    const outcome = await request.askQuestions(
      "AskUserQuestion",
      questions.map((question) => ({
        question,
        header: "",
        options: [{ label: "A", description: "" }],
        multiSelect: false,
      })),
    );
    yield* FakeEngine.answer(request, JSON.stringify(outcome));
  });
}

test("a press on an approval that the web app denied first says that the request is closed", async () => {
  askingEva();
  const bot = createBot();
  telegram.sendText(owner, "push");
  await settle(bot, () => approvalId() !== "");
  const id = approvalId();
  eva.sessions.answerApproval(id, "deny");
  await settle(bot, () => telegram.callsTo("editMessageText").length > 0);
  // The person pressed before the edit reached the phone.
  telegram.pressButton(owner, `a:${id}:allow`);
  await settle(bot, () => telegram.callsTo("editMessageReplyMarkup").length > 0);
  expect(telegram.callsTo("answerCallbackQuery")[0]?.params["text"]).toBe("This request is closed.");
  expect(telegram.callsTo("editMessageReplyMarkup")[0]?.params).toMatchObject({ chat_id: owner, message_id: 1 });
});

test("Allow and Do not ask again on a request that no longer waits never claim Allowed", async () => {
  createEva();
  const bot = createBot();
  const gone = "0f8b7a8e-1111-2222-3333-444455556666";
  telegram.pressButton(owner, `a:${gone}:allow`);
  telegram.pressButton(owner, `a:${gone}:always-yes`);
  telegram.pressButton(owner, `a:${gone}:always`);
  await settle(bot, () => telegram.callsTo("editMessageReplyMarkup").length >= 3);
  const toasts = telegram.callsTo("answerCallbackQuery").map((call) => call.params["text"]);
  expect(toasts).toEqual(["This request is closed.", "This request is closed.", "This request is closed."]);
});

test("a closed button whose message has no buttons any more still answers the press", async () => {
  createEva();
  const bot = createBot();
  telegram.failNext("editMessageReplyMarkup", 400, "Bad Request: message is not modified");
  telegram.pressButton(owner, "a:gone:deny");
  await settle(bot, () => telegram.callsTo("answerCallbackQuery").length > 0);
  expect(telegram.callsTo("answerCallbackQuery")[0]?.params["text"]).toBe("This request is closed.");
});

test("the answer of a long approval stays in its message", async () => {
  // A tool name with a space asks for no explanation, so nothing else makes the text shorter.
  askingEva("x".repeat(5000), "Run tool");
  const bot = createBot();
  telegram.sendText(owner, "go");
  await settle(bot, () => approvalId() !== "");
  expect(String(cards()[0]?.params["text"]).length).toBeLessThan(3500);
  expect(String(cards()[0]?.params["text"])).toEndWith("…");
  telegram.pressButton(owner, `a:${approvalId()}:deny`);
  await settle(bot, () => telegram.callsTo("editMessageText").length > 0);
  expect(editTexts()[0]).toEndWith("…\n\nDenied");
});

test("a long request never cuts an emoji in two", async () => {
  // 3459 units of text put the cut in the middle of the emoji.
  askingEva(`${"x".repeat(3434)}😀${"y".repeat(100)}`, "Run tool");
  const bot = createBot();
  telegram.sendText(owner, "go");
  await settle(bot, () => approvalId() !== "");
  const text = String(cards()[0]?.params["text"]);
  expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  expect(text).toEndWith("…");
  eva.sessions.answerApproval(approvalId(), "deny");
});

test("/stop during an approval says Stopped in its message", async () => {
  askingEva();
  const bot = createBot();
  telegram.sendText(owner, "push");
  await settle(bot, () => approvalId() !== "");
  telegram.sendText(owner, "/stop");
  await settle(bot, () => telegram.callsTo("editMessageText").length > 0 && telegram.sentTexts().includes("Stopped."));
  expect(editTexts()[0]).toBe("Eva wants to run Bash: git push\n\nStopped");
});

test("a stopped question says Stopped", async () => {
  askingQuestions("Which?");
  const bot = createBot();
  telegram.sendText(owner, "ask");
  await settle(bot, () => cards().length > 0);
  telegram.sendText(owner, "/stop");
  await settle(bot, () => telegram.callsTo("editMessageText").length > 0);
  expect(editTexts()[0]).toBe("Eva asked:\n\nStopped");
});

test("an approval pressed after the bot restarted loses its buttons and shows the answer", async () => {
  askingEva();
  const bot = createBot();
  telegram.sendText(owner, "push");
  await settle(bot, () => approvalId() !== "");
  const id = approvalId();
  await bot.stop();
  const restarted = createBot();
  telegram.pressButton(owner, `a:${id}:allow`);
  await settle(restarted, () => telegram.callsTo("editMessageText").length > 0);
  expect(telegram.callsTo("answerCallbackQuery")[0]?.params["text"]).toBe("Allowed");
  expect(telegram.callsTo("editMessageText")[0]?.params).toMatchObject({
    chat_id: owner,
    message_id: 1,
    text: "Eva wants to run Bash: git push\n\nAllowed",
  });
  await restarted.stop();
});

test("/status names the waiting requests, and its button shows them again", async () => {
  askingEva();
  const bot = createBot();
  telegram.sendText(owner, "push");
  await settle(bot, () => approvalId() !== "");
  const first = cards()[0];
  telegram.sendText(owner, "/status");
  await settle(bot, () => telegram.sentTexts().some((text) => text.includes("wait")));
  const status = telegram.callsTo("sendMessage").find((call) => String(call.params["text"]).includes("wait"));
  expect(String(status?.params["text"])).toContain("1 request waits for your answer.");
  expect(JSON.stringify(status?.params["reply_markup"])).toContain('"w:again"');
  telegram.pressButton(owner, "w:again");
  await settle(bot, () => cards().length === 2);
  expect(cards()[1]?.params["text"]).toBe(first?.params["text"]);
  // The old card loses its buttons, so only one card answers.
  const old = telegram.callsTo("editMessageReplyMarkup")[0]?.params;
  expect(old?.["message_id"]).toBe((first?.result as { message_id: number }).message_id);
  telegram.pressButton(owner, `a:${approvalId()}:allow`);
  await settle(bot, () => telegram.sentTexts().includes("allow"));
  expect(telegram.sentTexts()).toContain("allow");
});

test("/status says nothing about requests when none waits", async () => {
  createEva();
  const bot = createBot();
  telegram.sendText(owner, "/status");
  await settle(bot, () => telegram.callsTo("sendMessage").length > 0);
  expect(telegram.sentTexts()[0]).not.toContain("wait for your answer");
  expect(telegram.callsTo("sendMessage")[0]?.params["reply_markup"]).toBeUndefined();
});

test("Show them again with no waiting request says so", async () => {
  createEva();
  const bot = createBot();
  telegram.pressButton(owner, "w:again");
  await settle(bot, () => telegram.callsTo("answerCallbackQuery").length > 0);
  expect(telegram.callsTo("answerCallbackQuery")[0]?.params["text"]).toBe("No request waits.");
});

test("a question shows again with the answers so far", async () => {
  askingQuestions("First?", "Second?");
  const bot = createBot();
  telegram.sendText(owner, "ask");
  await settle(bot, () => cards().length > 0);
  const id = /"q:([^:"]+):0:0"/.exec(JSON.stringify(cards()[0]?.params["reply_markup"]))?.[1] ?? "";
  telegram.pressButton(owner, `q:${id}:0:0`);
  await settle(bot, () => telegram.callsTo("editMessageText").length > 0);
  telegram.pressButton(owner, "w:again");
  await settle(bot, () => cards().length === 2);
  expect(String(cards()[1]?.params["text"])).toContain("Question 2 of 2");
  expect(telegram.callsTo("editMessageReplyMarkup")).toHaveLength(1);
  telegram.pressButton(owner, `q:${id}:1:0`);
  await settle(bot, () => editTexts().some((text) => text.includes("Answered")));
});

test("a question card that the bot no longer knows says to show it again", async () => {
  askingQuestions("Which?");
  const bot = createBot();
  telegram.sendText(owner, "ask");
  await settle(bot, () => cards().length > 0);
  const id = /"q:([^:"]+):0:0"/.exec(JSON.stringify(cards()[0]?.params["reply_markup"]))?.[1] ?? "";
  await bot.stop();
  const restarted = createBot();
  telegram.pressButton(owner, `q:${id}:0:0`);
  telegram.pressButton(owner, "q:gone:0:0");
  await settle(restarted, () => telegram.callsTo("answerCallbackQuery").length === 2);
  expect(telegram.callsTo("answerCallbackQuery").map((call) => call.params["text"])).toEqual([
    "This question waits on an older card. Send /status to show it again.",
    "This question is closed.",
  ]);
  await settle(restarted, () => telegram.callsTo("editMessageReplyMarkup").length === 2);
  eva.sessions.answerApproval(id, "deny");
  await restarted.stop();
});

test("a request that Telegram refuses twice raises a problem that names /status", async () => {
  askingEva();
  const bot = createBot();
  telegram.failNext("sendMessage", 400, "Bad Request: chat not found", 2);
  telegram.sendText(owner, "push");
  await settle(bot, () => requestProblem() !== undefined);
  const alert = requestProblem();
  expect(alert).toContain("/status");
  expect(telegram.callsTo("sendMessage")).toHaveLength(3);
  // The alert itself reaches the chat.
  expect(telegram.sentTexts().at(-1)).toContain("/status");
  telegram.sendText(owner, "/status");
  await settle(bot, () => telegram.sentTexts().some((text) => text.includes("waits for your answer")));
  telegram.pressButton(owner, "w:again");
  await settle(bot, () => approvalId() !== "");
  await settle(bot, () => requestProblem() === undefined);
  expect(requestProblem()).toBeUndefined();
  eva.sessions.answerApproval(approvalId(), "deny");
});

test("a request that Telegram refuses once goes again", async () => {
  askingEva();
  const bot = createBot();
  telegram.failNext("sendMessage", 400, "Bad Request: chat not found", 1);
  telegram.sendText(owner, "push");
  await settle(bot, () => approvalId() !== "");
  expect(requestProblem()).toBeUndefined();
  eva.sessions.answerApproval(approvalId(), "deny");
});

test("hasOpenApproval tells whether a permission request waits in a chat", async () => {
  askingEva();
  const bot = createBot();
  // The key of the main chat, as `keyOf` builds it.
  const key = `${String(owner)}:main`;
  expect(bot.hasOpenApproval(key)).toBe(false);
  telegram.sendText(owner, "push");
  await settle(bot, () => approvalId() !== "");
  expect(bot.hasOpenApproval(key)).toBe(true);
  eva.sessions.answerApproval(approvalId(), "deny");
  expect(bot.hasOpenApproval(key)).toBe(false);
});
