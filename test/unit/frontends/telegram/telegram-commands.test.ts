import { describe, expect, test } from "bun:test";
import {
  createBot,
  owner,
  settle,
  startEva,
  telegram,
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
