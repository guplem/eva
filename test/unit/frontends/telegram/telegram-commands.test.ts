import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homePaths } from "../../../../src/core/settings/home.ts";
import {
  createBot,
  engine,
  eva,
  home,
  owner,
  settle,
  startEva,
  telegram,
  untilStopped,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

describe("/restart", () => {
  test("a second tap on Restart restarts Eva once", async () => {
    const restarts: string[] = [];
    startEva(undefined, { restartForUpdate: () => restarts.push("restart") });
    const bot = createBot();
    telegram.pressButton(owner, "r:now");
    telegram.pressButton(owner, "r:now");
    await settle(bot, () => restarts.length > 0 && telegram.sentTexts().length >= 2);
    await Bun.sleep(600);
    expect(telegram.sentTexts()).toEqual(["Restarting… Eva answers again in a moment.", "Eva restarts already."]);
    expect(restarts).toEqual(["restart"]);
  });
});

describe("/logs", () => {
  test("shows at most 100 entries, and says so when the person asks for more", async () => {
    const folder = homePaths(home).logsFolder;
    mkdirSync(folder, { recursive: true });
    const records = Array.from({ length: 300 }, (_, index) =>
      JSON.stringify({ at: "2026-10-14T10:00:00.000Z", level: "warn", message: `Warning ${String(index)}.` }),
    );
    writeFileSync(join(folder, "eva-2026-10-14.jsonl"), records.join("\n") + "\n");
    const bot = createBot();
    telegram.sendText(owner, "/logs 1000");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("at most")));
    const texts = telegram.sentTexts();
    expect(texts.at(-1)).toBe("/logs shows at most 100 entries.");
    expect(texts.slice(0, -1).join("\n").split("\n")).toHaveLength(100);
  });

  test("a count that is no positive number shows the 20 newest", async () => {
    const folder = homePaths(home).logsFolder;
    mkdirSync(folder, { recursive: true });
    const records = Array.from({ length: 30 }, (_, index) =>
      JSON.stringify({ at: "2026-10-14T10:00:00.000Z", level: "warn", message: `Warning ${String(index)}.` }),
    );
    writeFileSync(join(folder, "eva-2026-10-14.jsonl"), records.join("\n") + "\n");
    const bot = createBot();
    telegram.sendText(owner, "/logs -5");
    await settle(bot, () => telegram.sentTexts().length > 0);
    expect(telegram.sentTexts()[0]?.split("\n")).toHaveLength(20);
  });
});

describe("/stop", () => {
  test("says when a waiting message runs next, as the web's Stop lets it", async () => {
    startEva(untilStopped);
    const bot = createBot();
    telegram.sendText(owner, "work long");
    await settle(bot, () => engine.requests.length === 1);
    telegram.sendText(owner, "and then this");
    await settle(bot, () => eva.sessions.waitingMessages(eva.sessions.list()[0]!.id) === 1);
    telegram.sendText(owner, "/stop");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Stopping.")));
    expect(telegram.sentTexts()).toContain(
      "Stopping. 1 message waits, and Eva works on it next. Send /stop again to stop that too.",
    );
    await settle(bot, () => engine.requests.length === 2);
    expect(engine.requests[1]?.prompt).toContain("and then this");
  });
});
