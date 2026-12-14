/**
 * A typed text while Eva waits for an answer: it never waits silently, and it never goes to Eva
 * when it cannot tell which question it answers.
 */
import { expect, test } from "bun:test";
import type { FakeTurnScript } from "../../../support/fake-engine.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import {
  createBot,
  engine,
  owner,
  settle,
  startEva,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

const unseenText =
  "Eva waits for your answer to a request. Send /status and press Show them again. Your message was not sent.";
const questionText =
  "Eva waits for your answer to a question. To answer it, reply to its message. Your message was not sent.";

const question = (text: string): Parameters<Parameters<FakeTurnScript>[0]["askQuestions"]>[1][number] => ({
  question: text,
  header: "",
  options: [{ label: "A", description: "" }],
  multiSelect: false,
});

function cardCount(prefix: string): number {
  return telegram
    .callsTo("sendMessage")
    .filter((call) => JSON.stringify(call.params["reply_markup"] ?? "").includes(`"${prefix}:`)).length;
}

test("after a bot restart, a text during a permission request says how to see the request again", async () => {
  startEva(async function* (request) {
    const answer = await request.requestApproval({ requestId: "", toolName: "Bash", summary: "git push" });
    yield* FakeEngine.answer(request, answer);
  });
  const first = createBot();
  telegram.sendText(owner, "push");
  await settle(first, () => cardCount("a") === 1);
  await first.stop();
  const second = createBot();
  telegram.sendText(owner, "and then?");
  await settle(second, () => telegram.sentTexts().includes(unseenText));
  expect(turns()).toHaveLength(1);
});

test("with two open question forms, a typed text says to reply to a question, and goes nowhere", async () => {
  startEva(async function* (request) {
    const outcomes = await Promise.all([
      request.askQuestions("AskUserQuestion", [question("First?")]),
      request.askQuestions("AskUserQuestion", [question("Second?")]),
    ]);
    yield* FakeEngine.answer(request, JSON.stringify(outcomes));
  });
  const bot = createBot();
  telegram.sendText(owner, "ask me");
  await settle(bot, () => cardCount("q") === 2);
  telegram.sendText(owner, "my answer");
  await settle(bot, () => telegram.sentTexts().includes(questionText));
  expect(turns()).toHaveLength(1);
});

test("a reply to another message while a question waits says how to answer it, and goes nowhere", async () => {
  startEva(async function* (request) {
    const outcome = await request.askQuestions("AskUserQuestion", [question("Which?")]);
    yield* FakeEngine.answer(request, JSON.stringify(outcome));
  });
  const bot = createBot();
  telegram.sendText(owner, "ask me");
  await settle(bot, () => cardCount("q") === 1);
  telegram.sendMessageWith(owner, {
    text: "this one",
    reply_to_message: { message_id: 1, chat: { id: owner, type: "private" }, date: 1, text: "an old message" },
  });
  await settle(bot, () => telegram.sentTexts().includes(questionText));
  expect(turns()).toHaveLength(1);
});

/** The turns that reached the engine: a model call, such as an approval's explanation, is no turn. */
function turns(): unknown[] {
  return engine.requests.filter((request) => request.mode !== "model-call");
}
