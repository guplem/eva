import { afterEach, beforeEach, expect, test } from "bun:test";
import type { StepDetailsStore } from "../../../../src/core/sessions/step-details-store.ts";
import type { TurnStep } from "../../../../src/shared/turn-steps.ts";
import { chatRecord, partsNow, secret, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

const sender = { fromEva: false, projectReports: [], personText: null };
const activity = { toolCount: 0, commandCount: 0, taskCount: 0, steps: [], omittedSteps: 0, notes: [] };
const step: TurnStep = { kind: "command", text: "ls", isError: false, id: "t", input: "ls -l", output: "a.md" };
let parts: SessionParts;
beforeEach(() => {
  parts = sessionParts();
  parts.store.save(chatRecord("a", { historyLost: true }));
});
afterEach(() => parts.dispose());

test("a finished turn takes the engine session of its end event", () => {
  const { records, store } = parts;
  records.recordTurn(
    parts.tree.get("a"),
    {
      userText: "hello",
      answerText: "hi",
      ...sender,
      ...activity,
      contextTokens: 1,
      contextWindow: 2,
      model: "m",
      modelAlias: "opus",
      startSnapshot: null,
      endSnapshot: null,
    },
    {
      kind: "turn_finished",
      engineSessionId: "engine-new",
      lastMessageId: null,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: null,
      contextTokens: 1,
      contextWindow: 2,
      model: "m",
    },
    "last-text",
  );
  expect(store.get("a")).toMatchObject({
    engineSessionId: "engine-new",
    historyLost: false,
    lastTurnAt: partsNow.toISOString(),
    turns: [{ userText: "hello", lastMessageId: "last-text", failure: null }],
  });
});

test("a failed turn keeps its reason, and a lost history starts a new engine session", () => {
  const { records, store, events } = parts;
  const snapshots = { startSnapshot: "s", endSnapshot: null };
  records.recordFailure("a", `do ${secret}`, sender, ["part"], activity, false, snapshots);
  events.emit("a", { kind: "turn_failed", reason: "The engine broke." });
  records.recordFailure("a", "again", sender, [], activity, true, snapshots);
  records.recordFailure("gone", "again", sender, [], activity, false, snapshots);
  const chat = store.get("a");
  expect(chat?.turns.map((turn) => turn.failure)).toEqual(["The turn failed.", "The engine broke."]);
  expect(chat).toMatchObject({ historyLost: true, engineSessionId: "id-1" });
  expect(JSON.stringify(chat)).not.toContain(secret);
});

test("the details of the steps go to their own file", () => {
  const { records } = parts;
  const kept = records.keptSteps("a", [step]);
  expect(JSON.stringify(kept)).not.toContain("ls -l");
  expect(records.stepDetail("a", "t")).toEqual({ input: "ls -l", output: "a.md" });
  expect(records.stepDetail("a", "other")).toBeNull();
  expect(() => records.stepDetail("gone", "t")).toThrow("No session gone.");
});

test("a failed write of the details never loses the turn", () => {
  const broken = sessionParts({
    stepDetails: {
      addTurn: () => {
        throw new Error("no disk");
      },
    } as unknown as StepDetailsStore,
  });
  expect(broken.records.keptSteps("a", [step]).steps).toHaveLength(1);
  broken.dispose();
});

test("a note of the mode goes to the last turn and to the open pages, with no secret", () => {
  const { records, store, sent } = parts;
  records.addNoteToLastTurn("a", "nobody hears this");
  store.save(chatRecord("a", { turns: [{}, { notes: ["first"] }] }));
  records.addNoteToLastTurn("a", `see ${secret}`);
  expect(store.get("a")?.turns[1]?.notes).toHaveLength(2);
  expect(sent.map((event) => event.kind)).toEqual(["notice"]);
  expect(JSON.stringify([sent, store.list()])).not.toContain(secret);
});
