// The end of a turn in Telegram: the phone rings once, and "typing" shows only while Eva works.
import { expect, test } from "bun:test";
import type { TelegramBot } from "../../../../src/frontends/telegram/telegram-bot.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import type { FakeTelegram } from "../../../support/fake-telegram.ts";
import {
  createBot,
  eva,
  owner,
  pollFor,
  settle,
  startEvaWithoutModelCalls,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

const cards = (): ReturnType<FakeTelegram["callsTo"]> =>
  telegram
    .callsTo("sendMessage")
    .filter((sent) => /"[aq]:[^"]+"/.test(JSON.stringify(sent.params["reply_markup"] ?? "")));

const ringing = (): string[] =>
  telegram
    .callsTo("sendMessage")
    .filter((call) => call.params["disable_notification"] !== true)
    .map((call) => String(call.params["text"]));

const writeNote = [
  { kind: "tool_started", toolUseId: "t1", name: "Write", category: "tool", summary: "Write a.md" },
  { kind: "tool_finished", toolUseId: "t1", isError: false },
] as const;

async function runTurn(bot: TelegramBot): Promise<void> {
  telegram.sendText(owner, "save it");
  await settle(bot, () => eva.sessions.list()[0]?.turns.length === 1);
  await pollFor(bot, 300);
}

test("a turn whose last text came before a tool call rings the phone at its end", async () => {
  startEvaWithoutModelCalls((request) => {
    const [, end] = FakeEngine.answer(request, "x");
    return [{ kind: "text", text: "Saving the note now.", messageId: "m1" }, ...writeNote, ...(end ? [end] : [])];
  });
  await runTurn(createBot());
  expect(ringing()).toEqual(["Done."]);
  expect(telegram.sentTexts()).toEqual(["Saving the note now.", "Done."]);
});

test("a turn that ends with no text says that Eva finished", async () => {
  startEvaWithoutModelCalls((request) => {
    const [, end] = FakeEngine.answer(request, "x");
    return [...writeNote, ...(end ? [end] : [])];
  });
  await runTurn(createBot());
  expect(ringing()).toEqual(["Done."]);
});

test("a last block that is only an empty code fence sends nothing, so the turn end still rings", async () => {
  startEvaWithoutModelCalls((request) => {
    const [, end] = FakeEngine.answer(request, "x");
    return [{ kind: "text", text: "```\n```", messageId: "m1" }, ...(end ? [end] : [])];
  });
  await runTurn(createBot());
  expect(ringing()).toEqual(["Done."]);
});

test("a turn whose last block rang says no Done", async () => {
  startEvaWithoutModelCalls();
  await runTurn(createBot());
  expect(telegram.sentTexts()).toEqual(["answer 1"]);
  expect(ringing()).toEqual(["answer 1"]);
});

test("a failed turn says only why", async () => {
  startEvaWithoutModelCalls(() => [...writeNote, { kind: "turn_failed", reason: "no login" }]);
  await runTurn(createBot());
  expect(ringing()).toEqual(["The turn failed: no login"]);
});

test("typing pauses while a request waits for the person, and comes back after the answer", async () => {
  startEvaWithoutModelCalls(async function* (request) {
    const answer = await request.requestApproval({ requestId: "", toolName: "Bash", summary: "git push" });
    await Bun.sleep(300);
    yield* FakeEngine.answer(request, answer);
  });
  // The typing path: a group, the setting, or a refused draft (#1383).
  const bot = createBot();
  telegram.sendText(owner, "push");
  await settle(bot, () => cards().length > 0);
  await pollFor(bot, 100);
  const waiting = telegram.callsTo("sendChatAction").length;
  await pollFor(bot, 200);
  expect(telegram.callsTo("sendChatAction").length).toBe(waiting);
  const id = /"a:([^:"]+):allow"/.exec(JSON.stringify(cards()[0]?.params["reply_markup"]))?.[1] ?? "";
  telegram.pressButton(owner, `a:${id}:allow`);
  await settle(bot, () => telegram.callsTo("sendChatAction").length > waiting + 1);
  expect(telegram.callsTo("sendChatAction").length).toBeGreaterThan(waiting + 1);
  await settle(bot, () => telegram.sentTexts().includes("allow"));
  const ended = telegram.callsTo("sendChatAction").length;
  await pollFor(bot, 100);
  expect(telegram.callsTo("sendChatAction").length).toBe(ended);
});
