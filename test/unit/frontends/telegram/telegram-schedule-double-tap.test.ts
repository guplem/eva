/** Two quick taps on one Remove button: the second edit changes nothing, so it must send nothing. */
import { expect, test } from "bun:test";
import {
  createBot,
  owner,
  sandbox,
  settle,
  telegram,
  useTelegramTestbed,
  vaultPath,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

test("a double tap on Remove edits the list once and sends no second question", async () => {
  sandbox.write(
    vaultPath(),
    ".eva/schedules.json",
    JSON.stringify({
      version: 1,
      schedules: [{ id: "morning", name: "Morning", at: "10:45", prompt: "Plan my day." }],
    }),
  );
  const bot = createBot();
  telegram.sendText(owner, "/schedules");
  await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Morning (morning)")));
  telegram.pressButton(owner, "s:morning");
  telegram.pressButton(owner, "s:morning");
  await settle(bot, () => telegram.callsTo("editMessageText").length === 2);
  await bot.pollOnce();
  expect(telegram.sentTexts().filter((text) => text.startsWith("Remove Morning?"))).toEqual([]);
});
