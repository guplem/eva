import { afterEach, beforeEach, expect, test } from "bun:test";
import type { TurnMessage } from "../../../../src/shared/events.ts";
import { chatRecord, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

const message: TurnMessage = {
  userText: "hello",
  fromEva: false,
  personText: null,
  projectReports: [],
  turnIndex: 1,
  clientIds: [],
};
let parts: SessionParts;
beforeEach(() => {
  parts = sessionParts();
});
afterEach(() => parts.dispose());

test("a snapshot holds the message, the steps and the draft of each running turn, with the last seq", () => {
  const { running, events } = parts;
  running.setMessage("a", message);
  running.setSteps("b", []);
  running.addDraft("b", "old block", true);
  running.addDraft("b", "new", true);
  running.addDraft("b", " block", false);
  events.emit("a", { kind: "session_closed" });
  expect(running.runningTurns()).toEqual({
    seq: 1,
    turns: [
      { sessionId: "a", steps: [], draft: "", message },
      { sessionId: "b", steps: [], draft: "new block" },
    ],
  });
  running.endDraft("b");
  expect(running.runningTurns().turns[1]?.draft).toBe("");
});

test("two chats may use the same task id, and the end of a turn forgets only its own", () => {
  const { running } = parts;
  const task = { taskId: "t", description: "tests", state: "running" as const };
  running.setTask({ ...task, sessionId: "a" });
  running.setTask({ ...task, sessionId: "b" });
  expect(running.backgroundTasks().tasks).toHaveLength(2);
  running.forget("a");
  expect(running.backgroundTasks().tasks.map((kept) => kept.sessionId)).toEqual(["b"]);
});

test("turns that move before a running turn move its index, and the record keeps where it ran", () => {
  const { running } = parts;
  const record = chatRecord("a", { turns: [{}, {}, {}] });
  running.shiftTurn("a", 2);
  expect(running.ranInOf(record)).toEqual({});
  running.setMessage("a", message);
  running.shiftTurn("a", 0);
  running.shiftTurn("a", 2);
  expect(running.runningTurns().turns[0]?.message?.turnIndex).toBe(3);
  expect(running.ranInOf(record)).toEqual({ ranIn: { sessionId: "a", turnIndex: 1, engineSessionId: null } });
  // The end event forgets what a page can ask, but the record still needs the moved turns.
  running.forget("a");
  expect(running.ranInOf(record)).not.toEqual({});
  running.endRun("a");
  expect(running.ranInOf(record)).toEqual({});
});

test("a scheduled run stays marked until it ends", () => {
  const { running } = parts;
  running.setScheduled("a", true);
  expect(running.isScheduled("a")).toBe(true);
  running.endRun("a");
  expect(running.isScheduled("a")).toBe(false);
  running.setScheduled("a", true);
  running.setScheduled("a", false);
  expect(running.isScheduled("a")).toBe(false);
});
