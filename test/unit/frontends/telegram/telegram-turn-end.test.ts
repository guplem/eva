import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramBot, type TelegramBotOptions } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";
import { createGitSandbox, gitEnvironment, type GitSandbox, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";
import { testVaultKeyText } from "../../../support/vault-key.ts";

// The end of a turn in Telegram: the phone rings once, and "typing" shows only while Eva works.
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

function createBot(options: Partial<TelegramBotOptions> = {}): TelegramBot {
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
    typingIntervalMs: 20,
    sleep: () => Promise.resolve(),
    ...options,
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
  home = mkdtempSync(join(tmpdir(), "eva-tg-turn-end-"));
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

const ringing = (): string[] =>
  telegram
    .callsTo("sendMessage")
    .filter((call) => call.params["disable_notification"] !== true)
    .map((call) => String(call.params["text"]));

const writeNote = [
  { kind: "tool_started", toolUseId: "t1", name: "Write", category: "tool", summary: "Write a.md" },
  { kind: "tool_finished", toolUseId: "t1", isError: false },
] as const;

async function runTurn(bot: TelegramBot): Promise<void> {
  telegram.sendText(owner, "save it");
  await settle(bot, () => eva.sessions.list()[0]?.turns.length === 1);
  await settle(bot, () => false, 300);
}

test("a turn whose last text came before a tool call rings the phone at its end", async () => {
  createEva((request) => {
    const [, end] = FakeEngine.answer(request, "x");
    return [{ kind: "text", text: "Saving the note now.", messageId: "m1" }, ...writeNote, ...(end ? [end] : [])];
  });
  await runTurn(createBot());
  expect(ringing()).toEqual(["Done."]);
  expect(telegram.sentTexts()).toEqual(["Saving the note now.", "Done."]);
});

test("a turn that ends with no text says that Eva finished", async () => {
  createEva((request) => {
    const [, end] = FakeEngine.answer(request, "x");
    return [...writeNote, ...(end ? [end] : [])];
  });
  await runTurn(createBot());
  expect(ringing()).toEqual(["Done."]);
});

test("a last block that is only an empty code fence sends nothing, so the turn end still rings", async () => {
  createEva((request) => {
    const [, end] = FakeEngine.answer(request, "x");
    return [{ kind: "text", text: "```\n```", messageId: "m1" }, ...(end ? [end] : [])];
  });
  await runTurn(createBot());
  expect(ringing()).toEqual(["Done."]);
});

test("a turn whose last block rang says no Done", async () => {
  createEva();
  await runTurn(createBot());
  expect(telegram.sentTexts()).toEqual(["answer 1"]);
  expect(ringing()).toEqual(["answer 1"]);
});

test("a failed turn says only why", async () => {
  createEva(() => [...writeNote, { kind: "turn_failed", reason: "no login" }]);
  await runTurn(createBot());
  expect(ringing()).toEqual(["The turn failed: no login"]);
});

test("typing pauses while a request waits for the person, and comes back after the answer", async () => {
  createEva(async function* (request) {
    const answer = await request.requestApproval({ requestId: "", toolName: "Bash", summary: "git push" });
    await Bun.sleep(300);
    yield* FakeEngine.answer(request, answer);
  });
  // The typing path: a group, the setting, or a refused draft (#1383).
  const bot = createBot({ classicMessages: () => true });
  telegram.sendText(owner, "push");
  await settle(bot, () => cards().length > 0);
  await settle(bot, () => false, 100);
  const waiting = telegram.callsTo("sendChatAction").length;
  await settle(bot, () => false, 200);
  expect(telegram.callsTo("sendChatAction").length).toBe(waiting);
  const id = /"a:([^:"]+):allow"/.exec(JSON.stringify(cards()[0]?.params["reply_markup"]))?.[1] ?? "";
  telegram.pressButton(owner, `a:${id}:allow`);
  await settle(bot, () => telegram.callsTo("sendChatAction").length > waiting + 1);
  expect(telegram.callsTo("sendChatAction").length).toBeGreaterThan(waiting + 1);
  await settle(bot, () => telegram.sentTexts().includes("allow"));
  const ended = telegram.callsTo("sendChatAction").length;
  await settle(bot, () => false, 100);
  expect(telegram.callsTo("sendChatAction").length).toBe(ended);
});
