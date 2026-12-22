/** Work apart from the poll loop: its result and its failure both reach the chat. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramBackground } from "../../../../src/frontends/telegram/telegram-background.ts";
import { TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";

const owner = 4242;
let telegram: FakeTelegram;
let background: TelegramBackground;

beforeEach(() => {
  telegram = new FakeTelegram();
  background = new TelegramBackground({
    sender: new TelegramSender({
      api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
      sleep: () => Promise.resolve(),
    }),
    describeError: (error) => (error instanceof Error ? error.message : String(error)),
  });
});
afterEach(() => {
  telegram.stop();
});

async function waitFor(until: () => boolean): Promise<void> {
  for (let round = 0; round < 500 && !until(); round += 1) await Bun.sleep(5);
}

test("the first line goes before the result", async () => {
  background.runApart(owner, null, "Syncing…", () => Promise.resolve("The vault is in sync."));
  await waitFor(() => telegram.sentTexts().length === 2);
  expect(telegram.sentTexts()).toEqual(["Syncing…", "The vault is in sync."]);
});

test("a failure of the work reaches the chat with its reason", async () => {
  background.runApart(owner, null, "Syncing…", () => Promise.reject(new Error("no network")));
  await waitFor(() => telegram.sentTexts().length === 2);
  expect(telegram.sentTexts()).toEqual(["Syncing…", "The command failed: no network"]);
});
