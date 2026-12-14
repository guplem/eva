/**
 * After Disconnect and a pairing with another chat, the old chat (maybe a group that others read)
 * must get no answer and no Allow card. Eva forgets the topics of every chat but the paired one.
 */
import { expect, test } from "bun:test";
import { join } from "node:path";
import {
  loadBotState,
  saveBotState,
  targetOf,
  type BotState,
} from "../../../../src/frontends/telegram/telegram-state.ts";
import {
  createBot,
  home,
  owner,
  settle,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

const oldGroup = -1001;

function statePath(): string {
  return join(home, "state", "telegram.json");
}

function stateWithOldGroup(): BotState {
  return {
    offset: 0,
    topics: {
      [`${String(oldGroup)}:main`]: { sessionId: "old", openedByEva: false, renamed: true },
      [`${String(oldGroup)}:700`]: { sessionId: "old-topic", openedByEva: true, renamed: true },
      [`${String(owner)}:main`]: { sessionId: "mine", openedByEva: false, renamed: true },
    },
    scheduleTopics: { daily: 700 },
  };
}

test("targetOf finds no place in another chat than the paired one", () => {
  const state = stateWithOldGroup();
  expect(targetOf(state, "old", owner)).toBeNull();
  expect(targetOf(state, "old", oldGroup)).toEqual({ chatId: oldGroup, topicId: null });
  expect(targetOf(state, "mine", owner)).toEqual({ chatId: owner, topicId: null });
  expect(targetOf(state, "mine", null)).toBeNull();
});

test("a bot that starts forgets the topics of other chats", () => {
  saveBotState(statePath(), stateWithOldGroup());
  createBot(owner);
  expect(Object.keys(loadBotState(statePath()).topics)).toEqual([`${String(owner)}:main`]);
});

test("a pairing with another chat forgets the old chat's topics and schedule topics", async () => {
  saveBotState(statePath(), stateWithOldGroup());
  const bot = createBot(owner, { allowedChatId: null });
  telegram.sendText(owner, "PAIR-1234");
  await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Paired.")));
  const state = loadBotState(statePath());
  expect(Object.keys(state.topics)).toEqual([`${String(owner)}:main`]);
  expect(state.scheduleTopics).toEqual({});
});

test("a pairing with another chat forgets the schedule topics, even when the old chat kept no topic", async () => {
  saveBotState(statePath(), { offset: 0, chatId: oldGroup, topics: {}, scheduleTopics: { daily: 700 } });
  const bot = createBot(owner, { allowedChatId: null });
  telegram.sendText(owner, "PAIR-1234");
  await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Paired.")));
  const state = loadBotState(statePath());
  expect(state.scheduleTopics).toEqual({});
  expect(state.chatId).toBe(owner);
});

test("a bot of the same paired chat keeps its schedule topics", () => {
  saveBotState(statePath(), { offset: 0, chatId: owner, topics: {}, scheduleTopics: { daily: 700 } });
  createBot(owner);
  expect(loadBotState(statePath()).scheduleTopics).toEqual({ daily: 700 });
});
