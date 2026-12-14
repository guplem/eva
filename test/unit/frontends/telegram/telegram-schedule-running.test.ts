/** A scheduled run that ends with no answer (a quiet run) leaves no entry behind for /stop. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramFiles } from "../../../../src/frontends/telegram/telegram-files.ts";
import { TelegramSchedules } from "../../../../src/frontends/telegram/telegram-schedules.ts";
import { TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";
import type { BotState } from "../../../../src/frontends/telegram/telegram-state.ts";
import { eva, home, owner, telegram, useTelegramTestbed } from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

test("forget drops the running entry of a run's chat", async () => {
  const api = new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl });
  const sender = new TelegramSender({ api, sleep: () => Promise.resolve() });
  const state: BotState = { offset: 0, topics: {}, scheduleTopics: {} };
  const stopped: string[] = [];
  const schedules = new TelegramSchedules({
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
  await schedules.onEvent({
    kind: "schedule_fired",
    scheduleId: "morning",
    name: "Morning",
    text: null,
    file: null,
    sessionId: "run-1",
  });
  const topicId = state.scheduleTopics["morning"] ?? null;
  expect(schedules.runningIn(owner, topicId)).toBe("run-1");
  schedules.forget("other");
  expect(schedules.runningIn(owner, topicId)).toBe("run-1");
  schedules.forget("run-1");
  expect(schedules.runningIn(owner, topicId)).toBeNull();
});
