/**
 * Restart and Install act once. Their guard lives in memory, so a tap after Eva is back would act
 * again: the press takes the buttons away.
 */
import { expect, test } from "bun:test";
import {
  createBot,
  owner,
  settle,
  startEva,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

function buttonsRemoved(): number[] {
  return telegram
    .callsTo("editMessageReplyMarkup")
    .filter((call) => call.params["reply_markup"] === undefined)
    .map((call) => Number(call.params["message_id"]));
}

test("a press on Restart takes the button away", async () => {
  startEva(undefined, { restartForUpdate: () => undefined });
  const bot = createBot();
  telegram.sendText(owner, "/restart");
  await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Restart Eva now?")));
  const card = telegram.callsTo("sendMessage").at(-1)?.result as { message_id: number };
  telegram.pressButton(owner, "r:now");
  await settle(bot, () => buttonsRemoved().length > 0);
  expect(buttonsRemoved()).toEqual([card.message_id]);
});

test("a press on Install takes the buttons away", async () => {
  const bot = createBot();
  telegram.pressButton(owner, "u:1.0.0:go");
  await settle(bot, () => buttonsRemoved().length > 0);
  expect(buttonsRemoved()).toHaveLength(1);
});
