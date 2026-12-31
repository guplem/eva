import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homePaths } from "../../../../src/core/settings/home.ts";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramBot } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { EvaError } from "../../../../src/shared/errors.ts";
import { type FakeTurnScript } from "../../../support/fake-engine.ts";
import {
  owner,
  home,
  telegram,
  engine,
  eva,
  sleeps,
  logs,
  createEva,
  createBot,
  settle,
  fixedRemoteAccess,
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

/** Runs the poll loop until a condition holds, then stops it. */
async function runUntil(bot: TelegramBot, until: () => boolean): Promise<void> {
  const running = bot.run();
  for (let round = 0; round < 400 && !until(); round += 1) await Bun.sleep(5);
  await bot.stop();
  await running;
  if (!until()) throw new Error("the poll loop never reached the expected state");
}

describe("alerts, logs and restart", () => {
  const problem = {
    level: "error" as const,
    message: "The vault sync failed: disk full. Send /sync to try again.",
    resolvedMessage: "The vault sync works again.",
  };

  test("each alert goes to the main chat of the allowed chat, and its end too", async () => {
    const bot = createBot();
    eva.problems.report("vault_sync", problem);
    eva.problems.report("vault_sync", null);
    await settle(bot, () => telegram.sentTexts().length >= 2);
    expect(telegram.sentTexts()).toEqual([`Problem: ${problem.message}`, `Resolved: ${problem.resolvedMessage}`]);
    expect(telegram.callsTo("sendMessage")[0]?.params["message_thread_id"]).toBeUndefined();
    await bot.stop();
  });

  test("a chat that comes back at its time tells the main chat (#1521)", async () => {
    const bot = createBot();
    const chat = eva.chats.createAssistant({ source: "web" });
    eva.sessions.rename(chat.id, "Plan the garden");
    eva.sessions.setArchived(chat.id, true, new Date(clock.getTime() + 60_000).toISOString());
    clock = new Date(clock.getTime() + 60_000);
    eva.sessions.wakeReminders();
    await settle(bot, () => telegram.sentTexts().length > 0);
    expect(telegram.sentTexts()).toEqual(['Reminder: the chat "Plan the garden" is back in your list.']);
    // The button opens the chat, as a button of /chats does.
    expect(JSON.stringify(telegram.callsTo("sendMessage")[0]?.params["reply_markup"])).toContain(`o:${chat.id}`);
    await bot.stop();
  });

  test("one branch that comes back opens from its reminder (#1589)", async () => {
    const bot = createBot();
    const chat = eva.chats.createAssistant({ source: "web" });
    await eva.sessions.send(chat.id, "Plan the garden");
    const fork = eva.sessions.fork(chat.id, eva.sessions.get(chat.id).turns[0]?.lastMessageId ?? "");
    eva.sessions.setBranchArchived(fork.id, true, new Date(clock.getTime() + 60_000).toISOString());
    clock = new Date(clock.getTime() + 60_000);
    eva.sessions.wakeReminders();
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Reminder")));
    expect(telegram.sentTexts()).toContain(
      `Reminder: a branch of the chat "${eva.sessions.get(chat.id).title}" is back in your list.`,
    );
    const buttons = telegram.callsTo("sendMessage").map((call) => JSON.stringify(call.params["reply_markup"]));
    expect(buttons.join()).toContain(`o:${fork.id}`);
    await bot.stop();
  });

  test("a chat with an archived main line opens a branch in the list from its reminder (#1589)", async () => {
    const bot = createBot();
    const chat = eva.chats.createAssistant({ source: "web" });
    await eva.sessions.send(chat.id, "Plan the garden");
    const fork = eva.sessions.fork(chat.id, eva.sessions.get(chat.id).turns[0]?.lastMessageId ?? "");
    eva.sessions.rename(chat.id, "Garden");
    eva.sessions.setBranchArchived(chat.id, true);
    eva.sessions.setArchived(chat.id, true, new Date(clock.getTime() + 60_000).toISOString());
    clock = new Date(clock.getTime() + 60_000);
    eva.sessions.wakeReminders();
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Reminder")));
    const buttons = telegram.callsTo("sendMessage").map((call) => JSON.stringify(call.params["reply_markup"]));
    expect(buttons.join()).toContain(`o:${fork.id}`);
    // The topic of the fork gets the title of the chat now, not the copy from the time of the fork.
    telegram.pressButton(owner, `o:${fork.id}`);
    await settle(bot, () => telegram.callsTo("createForumTopic").length > 0);
    expect(telegram.callsTo("createForumTopic")[0]?.params["name"]).toBe("Garden");
    await bot.stop();
  });

  test("the vault structure news has a button, and the button starts the upgrade in a new chat (#773)", async () => {
    const bot = createBot();
    eva.reportStartMigrations({ machine: { kind: "done", applied: [], later: [] }, vault: null });
    const news = (): Record<string, unknown> | undefined =>
      telegram
        .callsTo("sendMessage")
        .find((call) => JSON.stringify(call.params["reply_markup"] ?? null).includes("v:upgrade"))?.params;
    await settle(bot, () => news() !== undefined);
    expect(String(news()?.["text"])).toContain("Vault and sync, Vault structure");
    expect(String(news()?.["text"])).not.toContain("/vault");
    telegram.pressButton(owner, "v:upgrade");
    await settle(bot, () => engine.requests.length === 1);
    expect(engine.requests[0]?.prompt).toContain("with the vault-upgrade skill");
    await eva.idle();
    telegram.pressButton(owner, "v:upgrade");
    await settle(bot, () => engine.requests.length === 2);
    expect(engine.requests[1]?.prompt).toContain("with the vault-upgrade skill");
    // Each start is a new chat, in a topic of its own.
    expect(telegram.callsTo("createForumTopic")).toHaveLength(2);
    expect(new Set(eva.sessions.list().map((session) => session.id)).size).toBe(2);
    await bot.stop();
  });

  test("the missing places warning has a Create them button that creates them (#1183)", async () => {
    const bot = createBot();
    rmSync(join(eva.status().vaultPath ?? "", "Projects"), { recursive: true, force: true });
    eva.reportStartMigrations({ machine: { kind: "done", applied: [], later: [] }, vault: null });
    const warning = (): Record<string, unknown> | undefined =>
      telegram
        .callsTo("sendMessage")
        .find((call) => JSON.stringify(call.params["reply_markup"] ?? null).includes("v:places"))?.params;
    await settle(bot, () => warning() !== undefined);
    expect(String(warning()?.["text"])).toContain("Projects/");
    telegram.pressButton(owner, "v:places");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("every place that Eva needs")));
    expect(existsSync(join(eva.status().vaultPath ?? "", "Projects", "AGENTS.md"))).toBe(true);
    // The end of the problem carries no button.
    await settle(bot, () =>
      telegram.sentTexts().some((text) => text.startsWith("Resolved: The vault has every place")),
    );
    await bot.stop();
  });

  test("the question about a deleted calendar event has its three answers as buttons (#1438)", async () => {
    const bot = createBot();
    eva.problems.report("thing_calendar:dentist", {
      level: "warn",
      message: "Someone changed the event.",
      resolvedMessage: "Agree again.",
    });
    const question = (): Record<string, unknown> | undefined =>
      telegram
        .callsTo("sendMessage")
        .find((call) => JSON.stringify(call.params["reply_markup"] ?? null).includes("k:dentist:restore"))?.params;
    await settle(bot, () => question() !== undefined);
    expect(JSON.stringify(question()?.["reply_markup"])).toContain("k:dentist:complete");
    expect(JSON.stringify(question()?.["reply_markup"])).toContain("k:dentist:clear");
    expect(JSON.stringify(question()?.["reply_markup"])).not.toContain("k:dentist:apply");
    telegram.pressButton(owner, "k:dentist:restore");
    // No Thing has this id, so the answer only closes the question.
    await settle(bot, () => telegram.sentTexts().some((text) => text === "Done."));
    expect(eva.status().problemDetails.map((detail) => detail.key)).not.toContain("thing_calendar:dentist");
    await bot.stop();
  });

  test("before pairing, an alert goes nowhere; after a stop, the bot sends no more alerts", async () => {
    const unpaired = createBot(null);
    eva.problems.report("vault_sync", problem);
    await unpaired.stop();
    const stopped = createBot();
    await stopped.stop();
    eva.problems.report("vault_sync", null);
    await Bun.sleep(20);
    expect(telegram.sentTexts()).toEqual([]);
  });

  test("/status starts with the verdict and the problem lines", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/status");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]).toStartWith("All good\nEva ");
    // A phone sees the version of Claude Code and the other tools too.
    expect(telegram.sentTexts()[0]).toMatch(/\nTools: /);
    eva.problems.report("vault_sync", problem);
    telegram.sendText(owner, "/status");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("1 problem\n")));
    expect(telegram.sentTexts().find((text) => text.startsWith("1 problem\n"))).toContain(`• ${problem.message}`);
  });

  test("/status names /link, not a terminal command, when phone access is not ready (#1073)", async () => {
    createEva(undefined, systemProcessRunner, {
      remoteAccess: fixedRemoteAccess({ url: null, problem: "Turn on HTTPS." }),
    });
    const bot = createBot();
    telegram.sendText(owner, "/status");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]).toContain("Phone access: not ready. Turn on HTTPS. Send /link for every step.");
    expect(telegram.sentTexts()[0]).not.toContain("eva link");
  });

  test("/logs shows the last warnings and errors, 20 by default, and /logs 2 only two", async () => {
    const folder = homePaths(home).logsFolder;
    mkdirSync(folder, { recursive: true });
    const records = Array.from({ length: 30 }, (_, index) =>
      JSON.stringify({ at: "2026-10-14T10:00:00.000Z", level: "error", message: `Error ${String(index)}.` }),
    );
    writeFileSync(join(folder, "eva-2026-10-14.jsonl"), records.join("\n") + "\n");
    const bot = createBot();
    telegram.sendText(owner, "/logs");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]?.split("\n")).toHaveLength(20);
    expect(telegram.sentTexts()[0]).toEndWith("2026-10-14 10:00 error Error 29.");
    telegram.sendText(owner, "/logs 2");
    await settle(bot, () => telegram.sentTexts().length >= 2);
    expect(telegram.sentTexts()[1]).toBe("2026-10-14 10:00 error Error 28.\n2026-10-14 10:00 error Error 29.");
  });

  test("/logs splits a long answer under Telegram's limit", async () => {
    const folder = homePaths(home).logsFolder;
    mkdirSync(folder, { recursive: true });
    const records = Array.from({ length: 100 }, (_, index) =>
      JSON.stringify({ at: "2026-10-14T10:00:00.000Z", level: "warn", message: `${"x".repeat(80)} ${String(index)}` }),
    );
    writeFileSync(join(folder, "eva-2026-10-14.jsonl"), records.join("\n") + "\n");
    const bot = createBot();
    telegram.sendText(owner, "/logs 100");
    await settle(bot, () => telegram.sentTexts().length >= 2);
    expect(telegram.sentTexts().every((text) => text.length < 4_096)).toBe(true);
    expect(telegram.sentTexts().join("\n").split("\n")).toHaveLength(100);
  });

  test("/restart asks first, names the running chats, and the button restarts Eva", async () => {
    const restarts: string[] = [];
    createEva(
      async function* (request) {
        await new Promise<void>((resolve) => {
          request.signal.addEventListener("abort", () => {
            resolve();
          });
        });
        yield { kind: "turn_failed", reason: "The turn was stopped." };
      },
      systemProcessRunner,
      { restartForUpdate: () => restarts.push("restart") },
    );
    const bot = createBot();
    telegram.sendText(owner, "work for a long time");
    await settle(bot, () => engine.requests.length === 1);
    telegram.sendText(owner, "/restart");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Restart Eva now?")));
    const question = telegram.callsTo("sendMessage").find((call) => String(call.params["text"]).includes("Restart"));
    expect(String(question?.params["text"])).toContain("1 chat is running");
    expect(JSON.stringify(question?.params["reply_markup"])).toContain('"r:now"');
    expect(JSON.stringify(question?.params["reply_markup"])).toContain('"r:now","style":"danger"');
    expect(restarts).toEqual([]);
    telegram.pressButton(owner, "r:now");
    await settle(bot, () => restarts.length === 1);
    expect(telegram.sentTexts()).toContain("Restarting… Eva answers again in a moment.");
    for (const session of eva.sessions.list()) eva.sessions.stop(session.id);
  });

  test("with no chat running, /restart only asks", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/restart");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]).toBe("Restart Eva now?");
  });

  test("a poll conflict is a problem at once; it clears at the next good poll", async () => {
    const bot = createBot();
    telegram.failNext("getUpdates", 409, "Conflict", 3);
    await bot.pollOnce();
    await bot.pollOnce();
    expect(eva.status().problems).toEqual([]);
    await bot.pollOnce();
    expect(eva.status().problems[0]).toContain("Another program polls this Telegram bot");
    await bot.pollOnce();
    expect(eva.status().problems).toEqual([]);
  });

  test("a poll that fails for more than 15 minutes is a problem, and a stop clears it", async () => {
    const bot = createBot();
    telegram.failNext("getUpdates", 502, "Bad Gateway", 3);
    await bot.pollOnce();
    clock = new Date(clock.getTime() + 15 * 60_000);
    await bot.pollOnce();
    expect(eva.status().problems).toEqual([]);
    clock = new Date(clock.getTime() + 1_000);
    await bot.pollOnce();
    expect(eva.status().problems[0]).toContain("Bad Gateway");
    await bot.stop();
    expect(eva.status().problems).toEqual([]);
  });
});

describe("one poller per bot (lessons 56, 57)", () => {
  test("three conflicts in two minutes pause the bot for ten minutes, even with a success between them", async () => {
    const bot = createBot();
    telegram.failNext("getUpdates", 409, "Conflict: terminated by other getUpdates request", 2);
    expect(await bot.pollOnce()).toBe(1_000);
    expect(await bot.pollOnce()).toBe(2_000);
    expect(await bot.pollOnce()).toBe(0);
    telegram.failNext("getUpdates", 409, "Conflict", 1);
    expect(await bot.pollOnce()).toBe(10 * 60_000);
    expect(bot.pollState()).toEqual({ kind: "conflict", since: "2026-10-14T10:30:00.000Z" });
    expect(logs.filter((log) => log.level === "error").map((log) => log.message)).toEqual([
      "Another program polls this Telegram bot. Eva pauses Telegram for 10 minutes.",
    ]);
  });

  test("conflicts spread over more than two minutes never pause the bot", async () => {
    const bot = createBot();
    for (let conflict = 0; conflict < 4; conflict += 1) {
      telegram.failNext("getUpdates", 409, "Conflict");
      expect(await bot.pollOnce()).toBeLessThan(60_001);
      clock = new Date(clock.getTime() + 61_000);
    }
    expect(bot.pollState().kind).toBe("failing");
  });

  test("after the pause, the bot polls again and leaves the conflict state", async () => {
    const bot = createBot();
    telegram.failNext("getUpdates", 409, "Conflict", 3);
    await runUntil(bot, () => sleeps.includes(10 * 60_000) && telegram.callsTo("getUpdates").length >= 5);
    expect(sleeps.slice(0, 3)).toEqual([1_000, 2_000, 10 * 60_000]);
    expect(bot.pollState()).toEqual({ kind: "polling" });
  });

  test("a failed poll waits 1 second, doubling to a 60-second cap, and a success resets the wait", async () => {
    const bot = createBot();
    telegram.failNext("getUpdates", 502, "Bad Gateway", 8);
    await runUntil(bot, () => telegram.callsTo("getUpdates").length >= 10);
    expect(sleeps).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
    expect(bot.pollState()).toEqual({ kind: "polling" });
    telegram.failNext("getUpdates", 502, "Bad Gateway", 1);
    await runUntil(bot, () => sleeps.length === 9);
    expect(sleeps.at(-1)).toBe(1_000);
  });

  test("a failed poll shows in the poll state until the next success", async () => {
    const bot = createBot();
    telegram.failNext("getUpdates", 502, "Bad Gateway");
    await bot.pollOnce();
    expect(bot.pollState()).toMatchObject({ kind: "failing", since: "2026-10-14T10:30:00.000Z" });
    await bot.pollOnce();
    expect(bot.pollState()).toEqual({ kind: "polling" });
  });

  test("a poll refused with 429 waits the time that Telegram asks for", async () => {
    const bot = createBot();
    telegram.failNext("getUpdates", 429, "Too Many Requests: retry after 7", 1, 7);
    expect(await bot.pollOnce()).toBe(7_000);
  });

  test("an unexpected error in the loop is logged, and polling continues", async () => {
    const blocker = join(home, "blocker");
    writeFileSync(blocker, "not a folder");
    const bot = createBot(owner, { statePath: join(blocker, "telegram.json") });
    telegram.sendText(owner, "/help");
    await runUntil(bot, () => logs.some((log) => log.message.includes("poll loop")));
    expect(sleeps).toEqual([1_000]);
  });

  test("a stop during a long wait ends the loop at once", async () => {
    // No sleep seam: the real wait of 1 second must end at the stop.
    const bot = new TelegramBot({
      api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
      eva,
      statePath: join(home, "state", "telegram.json"),
      allowedChatId: owner,
      allowedUserId: null,
      pairingCode: "PAIR-1234",
      onPaired: () => undefined,
      pollTimeoutSeconds: 0,
    });
    telegram.failNext("getUpdates", 502, "Bad Gateway");
    const running = bot.run();
    for (let round = 0; round < 400 && telegram.callsTo("getUpdates").length === 0; round += 1) await Bun.sleep(5);
    const stoppedAt = performance.now();
    await bot.stop();
    await running;
    expect(performance.now() - stoppedAt).toBeLessThan(800);
  });

  test("a stop confirms the offset with Telegram", async () => {
    const bot = createBot();
    telegram.sendText(owner, "/help");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    await bot.stop();
    const last = telegram.callsTo("getUpdates").at(-1);
    expect(last?.params).toMatchObject({ timeout: 0 });
    expect(Number(last?.params["offset"])).toBeGreaterThan(1);
  });
});

describe("voice notes (lesson 123)", () => {
  test("a voice note is echoed as Heard, then sent as the message", async () => {
    const heard: number[] = [];
    const bot = createBot(owner, {
      transcribe: (audio) => {
        heard.push(audio.length);
        return Promise.resolve(" Buy milk ");
      },
    });
    telegram.sendFile(owner, "voice", new Uint8Array([9, 9]));
    await settle(bot, () => engine.requests.length === 1);
    expect(heard).toEqual([2]);
    expect(telegram.sentTexts()).toContain("Heard: Buy milk");
    expect(engine.requests[0]?.prompt).toEndWith("Buy milk");
  });

  test("silence and a failed transcription each get a sentence", async () => {
    const results = [
      (): Promise<string> => Promise.resolve(""),
      (): Promise<string> => Promise.reject(new Error("whisper crashed")),
    ];
    const bot = createBot(owner, { transcribe: () => (results.shift() ?? (() => Promise.resolve("")))() });
    telegram.sendFile(owner, "voice", new Uint8Array([1]));
    telegram.sendFile(owner, "voice", new Uint8Array([2]));
    await settle(bot, () => telegram.sentTexts().length >= 2);
    expect(telegram.sentTexts()).toEqual([
      "The voice note holds no speech.",
      "The voice note could not be transcribed: whisper crashed",
    ]);
    expect(engine.requests).toEqual([]);
  });

  test("a machine without a transcriber says so", async () => {
    const bot = createBot();
    telegram.sendFile(owner, "voice", new Uint8Array([3]));
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]).toContain("not set up");
  });

  test("a machine whose voice model went away gives Eva's setup sentence as it is", async () => {
    const bot = createBot(owner, {
      transcribe: () =>
        Promise.reject(new EvaError("voice_unavailable", "Voice notes are not set up on this machine.")),
    });
    telegram.sendFile(owner, "voice", new Uint8Array([4]));
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()).toEqual(["Voice notes are not set up on this machine."]);
  });
});
