/** A run of Eva's work that ends with no answer (a quiet run) leaves no entry behind for /stop. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramFiles } from "../../../../src/frontends/telegram/telegram-files.ts";
import { TelegramEvaWork } from "../../../../src/frontends/telegram/telegram-eva-work.ts";
import { TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";
import type { BotState } from "../../../../src/frontends/telegram/telegram-state.ts";
import { eva, home, owner, telegram, useTelegramTestbed } from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

test("forget drops the running entry of a run's chat", async () => {
  const api = new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl });
  const sender = new TelegramSender({ api, sleep: () => Promise.resolve() });
  const state: BotState = { offset: 0, topics: {}, scheduleTopics: {} };
  const stopped: string[] = [];
  const evaWork = new TelegramEvaWork({
    api,
    sender,
    files: new TelegramFiles({
      api,
      sender,
      vaultPath: () => null,
      describeError: String,
      offersPath: join(home, "offers.json"),
    }),
    eva,
    state,
    saveState: () => undefined,
    pairedChat: () => owner,
    startTyping: () => undefined,
    stopTyping: (sessionId) => stopped.push(sessionId),
  });
  await evaWork.onEvent({
    kind: "eva_work_fired",
    thingId: "morning",
    name: "Morning",
    text: null,
    file: null,
    sessionId: "run-1",
  });
  const topicId = state.scheduleTopics["morning"] ?? null;
  expect(evaWork.runningIn(owner, topicId)).toBe("run-1");
  evaWork.forget("other");
  expect(evaWork.runningIn(owner, topicId)).toBe("run-1");
  evaWork.forget("run-1");
  expect(evaWork.runningIn(owner, topicId)).toBeNull();
});

test("a topic deleted in the app is opened again (lesson 70)", async () => {
  const api = new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl });
  const sender = new TelegramSender({ api, sleep: () => Promise.resolve() });
  const state: BotState = { offset: 0, topics: {}, scheduleTopics: {} };
  const evaWork = new TelegramEvaWork({
    api,
    sender,
    files: new TelegramFiles({
      api,
      sender,
      vaultPath: () => null,
      describeError: String,
      offersPath: join(home, "offers.json"),
    }),
    eva,
    state,
    saveState: () => undefined,
    pairedChat: () => owner,
    startTyping: () => undefined,
    stopTyping: () => undefined,
  });
  const fired = {
    kind: "eva_work_fired",
    thingId: "water",
    name: "Water",
    text: "Drink water.",
    file: null,
    sessionId: null,
  } as const;
  await evaWork.onEvent(fired);
  await evaWork.onEvent(fired);
  expect(telegram.callsTo("createForumTopic")).toHaveLength(1);
  telegram.failNext("sendChatAction", 400, "Bad Request: message thread not found");
  await evaWork.onEvent(fired);
  expect(telegram.callsTo("createForumTopic")).toHaveLength(2);
});
