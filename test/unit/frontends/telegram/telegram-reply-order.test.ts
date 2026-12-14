/** A suggested reply is a typed message: it waits behind a slow message of its topic, and meets the same checks. */
import { expect, test } from "bun:test";
import { FakeEngine } from "../../../support/fake-engine.ts";
import {
  createBot,
  engine,
  eva,
  owner,
  settle,
  startEva,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

function replyButton(): string | null {
  for (const call of telegram.callsTo("sendMessage")) {
    const found = /"(p:[^"]+)"/.exec(JSON.stringify(call.params["reply_markup"] ?? ""));
    if (found?.[1] !== undefined) return found[1];
  }
  return null;
}

test("a suggested reply pressed during a voice note's transcription goes after the voice note", async () => {
  startEva((request) => FakeEngine.answer(request, "Shall I?\n[[reply: Ship it]]"));
  let finish: (text: string) => void = () => undefined;
  let transcribing = false;
  const bot = createBot(owner, {
    transcribe: () =>
      new Promise<string>((resolve) => {
        transcribing = true;
        finish = resolve;
      }),
  });
  telegram.sendText(owner, "start");
  await settle(bot, () => replyButton() !== null);
  await eva.idle();
  telegram.sendFile(owner, "voice", new Uint8Array([1]));
  await settle(bot, () => transcribing);
  telegram.pressButton(owner, replyButton() ?? "p:none");
  await bot.pollOnce();
  await bot.pollOnce();
  finish("the voice words");
  await settle(bot, () =>
    engine.requests
      .map((request) => request.prompt)
      .join("\n")
      .includes("Ship it"),
  );
  await eva.idle();
  const prompts = engine.requests.map((request) => request.prompt).join("\n");
  expect(prompts.indexOf("the voice words")).toBeGreaterThan(-1);
  expect(prompts.indexOf("the voice words")).toBeLessThan(prompts.indexOf("Ship it"));
});
