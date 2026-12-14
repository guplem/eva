import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { HttpTelegramApi, type TelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramBot, type TelegramBotOptions } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import type { ApprovalQuestion } from "../../../../src/shared/events.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";
import { createGitSandbox, gitEnvironment, type GitSandbox, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";
import { testVaultKeyText } from "../../../support/vault-key.ts";

// What the bot does with each message from the person (#1382, group 3).
const owner = 4242;
let sandbox: GitSandbox;
let home: string;
let telegram: FakeTelegram;
let engine: FakeEngine;
let eva: Eva;

function createEva(script?: FakeTurnScript, gatherMs = 5): void {
  const fallback = new FakeEngine(script);
  // An approval asks the model for its explanation. It fails here, so no test sees an extra edit.
  engine = new FakeEngine((request) =>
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
    gatherMs,
  });
}

function createBot(extra: Partial<TelegramBotOptions> = {}, allowedChatId = owner): TelegramBot {
  return new TelegramBot({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    eva,
    statePath: join(home, "state", "telegram.json"),
    allowedChatId,
    allowedUserId: null,
    pairingCode: "PAIR-1234",
    onPaired: () => undefined,
    pollTimeoutSeconds: 0,
    // These tests check the classic messages; telegram-rich.test.ts checks the rich ones.
    classicMessages: () => true,
    typingIntervalMs: 1000,
    // A short real wait, so the quiet time of an album passes fast.
    sleep: (ms) => Bun.sleep(Math.min(ms, 60)),
    ...extra,
  });
}

async function settle(bot: TelegramBot, until: () => boolean, limitMs = 10_000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline && !until()) {
    await bot.pollOnce();
    await Bun.sleep(10);
  }
  if (!until()) throw new Error("the expected state never came");
}

/** A phone on a real network: each download takes a while. */
function slowDownloads(): TelegramApi {
  const api = new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl });
  const download = api.download.bind(api);
  api.download = async (path) => {
    await Bun.sleep(600);
    return download(path);
  };
  return api;
}

const prompts = (): string => engine.requests.map((request) => request.prompt).join("\n---\n");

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
  home = mkdtempSync(join(tmpdir(), "eva-telegram-received-"));
  telegram = new FakeTelegram();
}, gitHookTimeoutMs);
afterEach(async () => {
  await eva.idle();
  eva.stop();
  telegram.stop();
  sandbox.dispose();
  rmSync(home, { recursive: true, force: true });
}, gitHookTimeoutMs);

describe("albums", () => {
  test("an album of three photos is one message to Eva, with the caption and all three files", async () => {
    // A real gather window: the three files must still reach one turn.
    createEva(undefined, 1_000);
    const bot = createBot({ api: slowDownloads() });
    telegram.sendAlbum(owner, [new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3])], "Compare these");
    await settle(bot, () => engine.requests.length > 0);
    await eva.idle();
    expect(engine.requests).toHaveLength(1);
    expect(engine.requests[0]?.prompt).toContain("Compare these");
    expect((engine.requests[0]?.prompt.match(/saved as/g) ?? []).length).toBe(3);
  }, 30_000);

  test("a text sent right after an album comes after it", async () => {
    createEva();
    const bot = createBot({ api: slowDownloads() });
    telegram.sendAlbum(owner, [new Uint8Array([1]), new Uint8Array([2])], "Two photos");
    telegram.sendText(owner, "And this text comes last");
    await settle(bot, () => prompts().includes("comes last"));
    await eva.idle();
    expect(prompts().indexOf("Two photos")).toBeLessThan(prompts().indexOf("comes last"));
  }, 30_000);
});

describe("replies and forwards", () => {
  test("a reply gives Eva the quoted text before the person's words", async () => {
    createEva();
    const bot = createBot();
    telegram.sendMessageWith(owner, {
      text: "Yes, 3pm",
      reply_to_message: { message_id: 7, text: "Shall I book the dentist for Tuesday?" },
    });
    await settle(bot, () => engine.requests.length > 0);
    expect(engine.requests[0]?.prompt).toContain(
      "[The person replies to this message]\n> Shall I book the dentist for Tuesday?\n\nYes, 3pm",
    );
  });

  test("a reply that quotes a part gives only that part", async () => {
    createEva();
    const bot = createBot();
    telegram.sendMessageWith(owner, {
      text: "This one",
      reply_to_message: { message_id: 7, text: "Option one. Option two." },
      quote: { text: "Option two." },
    });
    await settle(bot, () => engine.requests.length > 0);
    expect(engine.requests[0]?.prompt).toContain("> Option two.\n\nThis one");
    expect(engine.requests[0]?.prompt).not.toContain("Option one.");
  });

  test("a forwarded message says so, and a message in a topic is no reply to the topic's start", async () => {
    createEva();
    const bot = createBot();
    telegram.sendMessageWith(owner, { text: "Lunch at noon?", forward_origin: { type: "hidden_user" } });
    await settle(bot, () => engine.requests.length > 0);
    expect(engine.requests[0]?.prompt).toContain("[The person forwards this message]\n\nLunch at noon?");
    await eva.idle();
    telegram.sendMessageWith(owner, {
      text: "In the topic",
      message_thread_id: 77,
      is_topic_message: true,
      reply_to_message: { message_id: 77, forum_topic_created: { name: "New chat" } },
    });
    await settle(bot, () => engine.requests.length > 1);
    expect(engine.requests[1]?.prompt).not.toContain("replies to this message");
  });
});

describe("commands", () => {
  test("a command in any letter case runs", async () => {
    createEva();
    const bot = createBot();
    telegram.sendText(owner, "/Stop");
    await settle(bot, () => telegram.sentTexts().length > 0);
    expect(telegram.sentTexts()).toEqual(["Eva is not working in this chat."]);
  });

  test("a text that starts with a path goes to Eva", async () => {
    createEva();
    const bot = createBot();
    telegram.sendText(owner, "/etc/hosts has a typo, fix it");
    await settle(bot, () => engine.requests.length > 0);
    expect(engine.requests[0]?.prompt).toContain("/etc/hosts has a typo, fix it");
  });

  test("an unknown command says that the message was not sent, and /start shows the commands", async () => {
    createEva();
    const bot = createBot();
    telegram.sendText(owner, "/frobnicate now");
    telegram.sendText(owner, "/start");
    await settle(bot, () => telegram.sentTexts().length >= 2);
    expect(telegram.sentTexts()[0]).toBe(
      "Eva does not know /frobnicate. Your message was not sent. /help shows the commands.",
    );
    expect(telegram.sentTexts()[1]).toContain("/help: ");
    expect(engine.requests).toEqual([]);
  });

  test("a command for another bot is ignored, and a command with Eva's own name runs", async () => {
    const group = -1001;
    createEva();
    const bot = createBot({}, group);
    telegram.sendText(group, "/stop@other_bot");
    telegram.sendText(group, "/STOP@Eva_Test_Bot");
    await settle(bot, () => telegram.sentTexts().length > 0);
    expect(telegram.sentTexts()).toEqual(["Eva is not working in this chat."]);
    expect(telegram.callsTo("getMe")).toHaveLength(1);
    expect(bot.botUsername()).toBe("eva_test_bot");
  });

  test("with no bot name from Telegram, a command for any bot name runs", async () => {
    createEva();
    const bot = createBot();
    telegram.failNext("getMe", 500, "Internal Server Error");
    telegram.sendText(owner, "/stop@other_bot");
    await settle(bot, () => telegram.sentTexts().length > 0);
    expect(telegram.sentTexts()).toEqual(["Eva is not working in this chat."]);
    expect(bot.botUsername()).toBeNull();
  });
});

describe("edits, old buttons and unreadable content", () => {
  test("an edited text gets one sentence for each edited message", async () => {
    createEva();
    const bot = createBot();
    telegram.sendText(owner, "/stop");
    await settle(bot, () => telegram.sentTexts().length === 1);
    telegram.editMessageWith(owner, { text: "/stop now", edit_date: 5 });
    telegram.editMessageWith(owner, { text: "/stop now!", edit_date: 6 });
    telegram.sendText(owner, "/stop");
    await settle(bot, () => telegram.sentTexts().length === 3);
    expect(telegram.sentTexts()).toEqual([
      "Eva is not working in this chat.",
      "Eva does not read edits. Send the message again.",
      "Eva is not working in this chat.",
    ]);
    expect(engine.requests).toEqual([]);
  });

  test("an edit from a stranger gets no reply", async () => {
    createEva();
    const bot = createBot();
    telegram.editMessageWith(9999, { text: "changed" });
    telegram.sendText(owner, "/stop");
    await settle(bot, () => telegram.sentTexts().length === 1);
    expect(telegram.sentTexts()).toEqual(["Eva is not working in this chat."]);
  });

  test("a button that Telegram no longer gives in place says that it is too old, and does nothing", async () => {
    createEva();
    const bot = createBot();
    telegram.pressOldButton(owner, "r:now");
    await settle(bot, () => telegram.callsTo("answerCallbackQuery").length === 1);
    expect(telegram.callsTo("answerCallbackQuery")[0]?.params["text"]).toBe(
      "This button is too old. Send the command again.",
    );
    expect(telegram.sentTexts()).toEqual([]);
  });

  test("a sticker with a caption says that the caption was not sent", async () => {
    createEva();
    const bot = createBot();
    telegram.sendMessageWith(owner, { sticker: { file_id: "s" }, caption: "look" });
    await settle(bot, () => telegram.sentTexts().length === 1);
    expect(telegram.sentTexts()).toEqual(["Eva cannot read stickers yet. Your message was not sent."]);
  });
});

describe("open questions and permission requests", () => {
  const which: ApprovalQuestion[] = [
    {
      question: "Which?",
      header: "",
      options: [
        { label: "A", description: "" },
        { label: "B", description: "" },
      ],
      multiSelect: false,
    },
  ];

  test("a plain text while a question is open answers it", async () => {
    const outcomes: unknown[] = [];
    createEva(async function* (request, turn) {
      if (turn === 1) outcomes.push(await request.askQuestions("AskUserQuestion", which));
      yield* FakeEngine.answer(request, "ok");
    });
    const bot = createBot();
    telegram.sendText(owner, "ask me");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Which?")));
    telegram.sendText(owner, "B please");
    await settle(bot, () => outcomes.length > 0);
    expect(outcomes).toEqual([[{ selected: [], other: "B please" }]]);
    await eva.idle();
    expect(engine.requests.filter((request) => request.mode !== "model-call")).toHaveLength(1);
  });

  test("a text while a permission request is open is not sent, and says to press a button", async () => {
    const answers: unknown[] = [];
    createEva(async function* (request, turn) {
      if (turn === 1)
        answers.push(await request.requestApproval({ requestId: "", toolName: "Bash", summary: "git push" }));
      yield* FakeEngine.answer(request, "ok");
    });
    const bot = createBot();
    telegram.sendText(owner, "push it");
    await settle(bot, () => eva.sessions.pendingApprovals().length > 0 && telegram.sentTexts().length > 0);
    telegram.sendText(owner, "and then tidy up");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Press Allow or Deny")));
    expect(telegram.sentTexts()).toContain(
      "Eva waits for your answer above. Press Allow or Deny. Your message was not sent.",
    );
    const [approval] = eva.sessions.pendingApprovals();
    telegram.pressButton(owner, `a:${approval?.requestId ?? ""}:allow`);
    await settle(bot, () => answers.length > 0);
    await eva.idle();
    expect(prompts()).not.toContain("tidy up");
  });
});

describe("slow messages run apart from the poll loop", () => {
  test("/stop answers while a voice note is read, and a later text waits for the voice note", async () => {
    createEva();
    let finish: (text: string) => void = () => undefined;
    const bot = createBot({
      transcribe: () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    });
    telegram.sendFile(owner, "voice", new Uint8Array([1]));
    telegram.sendText(owner, "The text after the voice note");
    telegram.sendText(owner, "/stop");
    await settle(bot, () => telegram.sentTexts().includes("Eva is not working in this chat."));
    expect(engine.requests).toEqual([]);
    finish("The voice note");
    await settle(bot, () => prompts().includes("after the voice"));
    await eva.idle();
    expect(prompts().indexOf("The voice note")).toBeLessThan(prompts().indexOf("after the voice"));
  });
});
