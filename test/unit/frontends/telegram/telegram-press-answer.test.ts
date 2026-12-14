/** Each press gets its answer, even when the core refuses it: else the phone shows a spinner. */
import { expect, test } from "bun:test";
import { FakeEngine } from "../../../support/fake-engine.ts";
import {
  createBot,
  owner,
  settle,
  startEva,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

test("an Allow press that the core refuses still answers the press, with no claim that it allowed", async () => {
  startEva(async function* (request) {
    const outcome = await request.askQuestions("AskUserQuestion", [
      { question: "Which one?", header: "", options: [{ label: "A", description: "" }], multiSelect: false },
    ]);
    yield* FakeEngine.answer(request, JSON.stringify(outcome));
  });
  const bot = createBot();
  telegram.sendText(owner, "ask me");
  const requestId = (): string =>
    /"q:([^:"]+):/.exec(JSON.stringify(telegram.callsTo("sendMessage").map((call) => call.params)))?.[1] ?? "";
  await settle(bot, () => requestId() !== "");
  // An Allow button on a question, such as from an old card: the core refuses an allow with no answers.
  telegram.pressButton(owner, `a:${requestId()}:allow`);
  await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("The message failed")));
  const answers = telegram.callsTo("answerCallbackQuery");
  expect(answers).toHaveLength(1);
  expect(answers[0]?.params["text"]).toBeUndefined();
});
