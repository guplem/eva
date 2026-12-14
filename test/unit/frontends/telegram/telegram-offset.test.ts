/**
 * The poll offset belongs to one bot: a new token starts at 0 and forgets the old bot's topics.
 * After a quiet day, the polls ask from 0 until an update comes, because Telegram picks a random next update id after
 * a week with no update.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { botIdOf, loadBotState, saveBotState } from "../../../../src/frontends/telegram/telegram-state.ts";
import {
  clock,
  createBot,
  home,
  owner,
  setClock,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

const hour = 60 * 60_000;

function statePath(): string {
  return join(home, "state", "telegram.json");
}

function polledOffsets(): number[] {
  return telegram.callsTo("getUpdates").map((call) => Number(call.params["offset"]));
}

function saveOldState(botId: number, lastUpdateAt: Date = clock, offset = 50): void {
  saveBotState(statePath(), {
    offset,
    botId,
    lastUpdateAt: lastUpdateAt.toISOString(),
    topics: { [`${String(owner)}:main`]: { sessionId: "s1", openedByEva: false, renamed: true } },
    scheduleTopics: { daily: 9 },
  });
}

test("the bot id is the number before the colon of the token, or null", () => {
  expect(botIdOf("123456:secret-part")).toBe(123456);
  expect(botIdOf("no-colon")).toBeNull();
  expect(botIdOf(":x")).toBeNull();
});

test("a new bot starts at offset 0 and forgets the topics of the old bot", async () => {
  saveOldState(111);
  const bot = createBot(owner, { botId: 222 });
  await bot.pollOnce();
  expect(polledOffsets()).toEqual([0]);
  const state = loadBotState(statePath());
  expect(state).toMatchObject({ botId: 222, topics: {}, scheduleTopics: {} });
  expect(readFileSync(statePath(), "utf-8")).not.toContain("secret");
});

test("the same bot keeps its offset and its topics", async () => {
  saveOldState(222);
  const bot = createBot(owner, { botId: 222 });
  await bot.pollOnce();
  expect(polledOffsets()).toEqual([50]);
  expect(Object.keys(loadBotState(statePath()).topics)).toEqual([`${String(owner)}:main`]);
});

test("a state file from before the bot id keeps its offset, and learns the bot id", async () => {
  saveBotState(statePath(), { offset: 50, topics: {}, scheduleTopics: {} });
  const bot = createBot(owner, { botId: 222 });
  await bot.pollOnce();
  expect(polledOffsets()).toEqual([50]);
  expect(loadBotState(statePath()).botId).toBe(222);
});

test("after a day with no update, every poll asks from offset 0 until an update comes", async () => {
  saveOldState(222, new Date(clock.getTime() - 25 * hour));
  const bot = createBot(owner, { botId: 222 });
  await bot.pollOnce();
  expect(loadBotState(statePath()).offset).toBe(0);
  await bot.pollOnce();
  expect(polledOffsets()).toEqual([0, 0]);
});

test("after a quiet day and a failed poll, an update with a low id still comes", async () => {
  saveOldState(222, new Date(clock.getTime() - 25 * hour));
  const bot = createBot(owner, { botId: 222 });
  await bot.pollOnce();
  telegram.failNext5xx("getUpdates");
  await bot.pollOnce();
  telegram.sendText(owner, "/help");
  await bot.pollOnce();
  expect(polledOffsets()).toEqual([0, 0, 0]);
  expect(telegram.callsTo("sendMessage").length).toBeGreaterThan(0);
  await bot.pollOnce();
  expect(polledOffsets()[3]).toBe(2);
});

test("an update keeps the offset: the next quiet day counts from it", async () => {
  saveOldState(222, new Date(clock.getTime() - 23 * hour), 1);
  const bot = createBot(owner, { botId: 222 });
  telegram.sendText(owner, "/help");
  await bot.pollOnce();
  setClock(new Date(clock.getTime() + 2 * hour));
  await bot.pollOnce();
  const offsets = polledOffsets();
  expect(offsets[0]).toBe(1);
  expect(offsets[1]).toBe(2);
});
