/** Work that still waits in the inbox at a stop must not start a turn or a "typing" that nothing ends. */
import { expect, test } from "bun:test";
import {
  createBot,
  engine,
  owner,
  settle,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

test("a voice note that ends its transcription after the stop sends nothing to Eva and shows no typing", async () => {
  let finish: (text: string) => void = () => undefined;
  let started = false;
  const bot = createBot(owner, {
    transcribe: () =>
      new Promise<string>((resolve) => {
        started = true;
        finish = resolve;
      }),
  });
  telegram.sendFile(owner, "voice", new Uint8Array([1]));
  await settle(bot, () => started);
  await bot.stop();
  const actionsAtStop = telegram.callsTo("sendChatAction").length;
  finish("hello after the stop");
  await Bun.sleep(100);
  expect(telegram.callsTo("sendChatAction")).toHaveLength(actionsAtStop);
  expect(engine.requests).toEqual([]);
});
