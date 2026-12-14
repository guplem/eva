/**
 * Work that still waits in the inbox at a stop: its update is already confirmed, so the text still
 * reaches the core, which runs the turn. The bot starts no "typing" that nothing ends.
 */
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

test("a voice note that ends its transcription after the stop still reaches Eva and shows no typing", async () => {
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
  for (let tries = 0; tries < 200 && engine.requests.length === 0; tries += 1) await Bun.sleep(10);
  expect(engine.requests.some((request) => request.prompt.includes("hello after the stop"))).toBe(true);
  expect(telegram.callsTo("sendChatAction")).toHaveLength(actionsAtStop);
});
