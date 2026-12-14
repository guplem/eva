/**
 * A chat id with no person, such as one that `eva setup` saved, is safe only in a private chat,
 * where the chat is the person. In a group, anyone could act and press Allow.
 */
import { expect, test } from "bun:test";
import {
  createBot,
  engine,
  eva,
  owner,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

const group = -1001;

test("in a group with no paired person, a message from anyone gets the stranger line and reaches no chat", async () => {
  const bot = createBot(group, { allowedUserId: null });
  telegram.sendText(group, "do the work", undefined, owner);
  await bot.pollOnce();
  await eva.idle();
  expect(engine.requests).toEqual([]);
  expect(eva.sessions.list()).toEqual([]);
  expect(telegram.sentTexts()).toEqual(["Only the person who paired Eva can use her here."]);
});

test("in a group with no paired person, a button press does nothing", async () => {
  const bot = createBot(group, { allowedUserId: null });
  telegram.pressButton(group, "r:now", undefined, owner);
  await bot.pollOnce();
  expect(telegram.sentTexts()).toEqual([]);
});

test("in a private chat with no paired person, the chat itself is the person", async () => {
  const bot = createBot(owner, { allowedUserId: null });
  telegram.sendText(owner, "/help");
  await bot.pollOnce();
  expect(telegram.sentTexts()[0]).toContain("/new");
});
