/** A bot that fails to start must reach the web page: the card would say that Eva uses it. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { createHomeFolders, defaultConfig, homePaths, type HomePaths } from "../../../../src/core/settings/home.ts";
import { HubTelegram } from "../../../../src/frontends/telegram/telegram-start.ts";
import type { LogLevel } from "../../../../src/shared/logger.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";

let root: string;
let paths: HomePaths;
let eva: Eva;
let hub: HubTelegram | null;
let logs: { level: LogLevel; message: string }[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-tg-start-failure-"));
  paths = homePaths(join(root, "home"));
  createHomeFolders(paths);
  logs = [];
  hub = null;
  eva = new Eva({
    paths,
    config: defaultConfig,
    secrets: {},
    engines: [],
    runner: systemProcessRunner,
    processEnvironment: {},
    now: () => new Date("2026-10-18T10:00:00Z"),
    basePrompt: "Base.",
  });
});
afterEach(async () => {
  await hub?.stop();
  await eva.idle();
  eva.stop();
  rmSync(root, { recursive: true, force: true });
});

function startProblem(): { level: string; message: string } | undefined {
  return eva.status().problemDetails.find((problem) => problem.key === "telegram_start");
}

async function waitFor(until: () => boolean): Promise<void> {
  for (let round = 0; round < 400 && !until(); round += 1) await Bun.sleep(5);
}

test("a start that throws is logged and reported, and the next good start clears the problem", async () => {
  let fail = true;
  hub = new HubTelegram(
    eva,
    () => {
      if (fail) throw new Error("the state folder is full");
      return { stop: () => Promise.resolve() };
    },
    { log: (level, message) => logs.push({ level, message }) },
  );
  await waitFor(() => startProblem() !== undefined);
  expect(startProblem()).toMatchObject({
    level: "error",
    message: "Eva could not start the Telegram bot: the state folder is full",
  });
  expect(logs.some((log) => log.level === "error" && log.message.includes("Telegram bot"))).toBe(true);
  fail = false;
  await eva.settings.saveSecret("telegramBotToken", "123456:another-token");
  await waitFor(() => startProblem() === undefined);
  expect(startProblem()).toBeUndefined();
});
