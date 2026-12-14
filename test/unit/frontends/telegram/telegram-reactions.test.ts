/** The received sign (#1383): a 👀 reaction, which turns off only when Telegram refuses the reaction itself. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramReactions } from "../../../../src/frontends/telegram/telegram-reactions.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";

const owner = 4242;
let telegram: FakeTelegram;
let reactions: TelegramReactions;
let logs: string[];
/** The fake numbers the messages from 100 on, and only `sendText` takes a number here. */
let nextMessageId: number;

beforeEach(() => {
  telegram = new FakeTelegram();
  logs = [];
  nextMessageId = 100;
  reactions = new TelegramReactions(new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }), {
    log: (_level, message) => logs.push(message),
  });
});
afterEach(() => {
  telegram.stop();
});

/** Reacts to a new message of the person and waits for Telegram's answer. */
async function react(): Promise<void> {
  telegram.sendText(owner, "hi");
  reactions.received(owner, nextMessageId++);
  for (let round = 0; round < 20; round += 1) await Bun.sleep(2);
}

test("a deleted message refuses its reaction, and the sign stays on", async () => {
  reactions.received(owner, 999);
  await Bun.sleep(40);
  await react();
  expect(telegram.callsTo("setMessageReaction").at(-1)?.result).toBe(true);
  expect(logs).toEqual([]);
});

test("a refusal that names the reaction or the method turns the sign off", async () => {
  telegram.failNext("setMessageReaction", 400, "Bad Request: REACTION_INVALID");
  await react();
  await react();
  expect(telegram.callsTo("setMessageReaction")).toHaveLength(1);
  expect(logs).toHaveLength(1);
  const other = new TelegramReactions(new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }));
  telegram.failNext("setMessageReaction", 404, "Not Found");
  other.received(owner, 1);
  await Bun.sleep(40);
  other.received(owner, 1);
  await Bun.sleep(40);
  expect(telegram.callsTo("setMessageReaction")).toHaveLength(2);
});

test("three refusals of any kind in a row turn the sign off; a reaction that works starts the count again", async () => {
  telegram.failNext("setMessageReaction", 400, "Bad Request: something odd", 2);
  await react();
  await react();
  await react();
  telegram.failNext("setMessageReaction", 400, "Bad Request: something odd", 3);
  await react();
  await react();
  await react();
  await react();
  expect(telegram.callsTo("setMessageReaction")).toHaveLength(6);
  expect(logs).toHaveLength(1);
});
