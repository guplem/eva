/** A group that becomes a supergroup mid-turn: the answer still arrives, at the new id. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";

const oldGroup = -100;
const supergroup = -1009;
let telegram: FakeTelegram;
let sender: TelegramSender;

beforeEach(() => {
  telegram = new FakeTelegram();
  sender = new TelegramSender({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    sleep: () => Promise.resolve(),
  });
  telegram.migrateChat(oldGroup, supergroup);
});
afterEach(() => {
  telegram.stop();
});

function delivered(): { chatId: unknown; text: string }[] {
  return telegram
    .callsTo("sendMessage")
    .filter((call) => call.result !== undefined)
    .map((call) => ({ chatId: call.params["chat_id"], text: String(call.params["text"]) }));
}

test("a plain send to the old id goes once more to the new id", async () => {
  expect(await sender.send(oldGroup, null, "The answer.")).not.toBeNull();
  expect(delivered()).toEqual([{ chatId: supergroup, text: "The answer." }]);
});

test("an answer in HTML goes to the new id, with its format", async () => {
  await sender.sendAnswer(oldGroup, null, "**Done.**");
  expect(delivered()).toEqual([{ chatId: supergroup, text: "<b>Done.</b>" }]);
});

test("an upload to the old id goes once more to the new id", async () => {
  await sender.upload("sendDocument", oldGroup, null, { field: "document", name: "a.txt", bytes: new Uint8Array([1]) });
  const uploads = telegram.callsTo("sendDocument").filter((call) => call.result !== undefined);
  expect(uploads.map((call) => Number(call.params["chat_id"]))).toEqual([supergroup]);
});
