import { describe, expect, test } from "bun:test";
import {
  applyEvent,
  emptyLiveState,
  forgetTaskEvents,
  latestId,
  stepsWithDraft,
  startRecovery,
  afterFailedTurnsRead,
  withRunningTurns,
  withTasks,
  type LiveState,
} from "../../../../../../src/frontends/web/client/api/live-state.ts";
import type { EngineEventPayload, SessionEvent } from "../../../../../../src/shared/events.ts";
import { historyLostNote } from "../../../../../../src/shared/turn-steps.ts";

const finished = {
  engineSessionId: "e1",
  lastMessageId: null,
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  costUsd: null,
  contextTokens: null,
  contextWindow: null,
  model: null,
} as const;

let seq = 0;
function event(payload: EngineEventPayload, sessionId = "s1"): SessionEvent {
  seq += 1;
  return { ...payload, sessionId, seq, at: "2026-10-18T10:00:00.000Z" };
}

function run(payloads: readonly EngineEventPayload[], sessionId = "s1"): LiveState {
  return payloads.reduce((state, payload) => applyEvent(state, event(payload, sessionId)), emptyLiveState);
}

describe("applyEvent", () => {
  test("the core's own events change nothing of a running turn", () => {
    const stamp = { sessionId: "s1", seq: 1, at: "2026-10-18T10:00:00.000Z" };
    const core: SessionEvent[] = [
      { ...stamp, kind: "project_work_started", projectId: "p", projectSessionId: "q", request: "r" },
      { ...stamp, kind: "session_deleted" },
    ];
    expect(core.reduce(applyEvent, emptyLiveState)).toBe(emptyLiveState);
  });

  test("a deleted branch names the fork that took its place, through every later delete (issue 647)", () => {
    const stamp = { seq: 1, at: "2026-10-18T10:00:00.000Z" };
    const state = [
      { ...stamp, sessionId: "main", kind: "session_deleted", heirId: "fork1" },
      { ...stamp, sessionId: "fork1", kind: "session_deleted", heirId: "fork2" },
    ].reduce<LiveState>((current, next) => applyEvent(current, next as SessionEvent), emptyLiveState);
    expect(state.heirs).toEqual({ main: "fork1", fork1: "fork2" });
    expect(latestId("main", state.heirs)).toBe("fork2");
    expect(latestId("other", state.heirs)).toBe("other");
    // Only a damaged list holds a loop: the walk still ends, on one of its ids.
    expect(["a", "b"]).toContain(latestId("a", { a: "b", b: "a" }));
  });

  test("project work of a running turn shows as a task step of that turn", () => {
    const stamp = { sessionId: "s1", seq: 1, at: "2026-10-18T10:00:00.000Z" };
    const running = applyEvent(emptyLiveState, { ...stamp, kind: "message_received", text: "Hi", origin: "api" });
    const state = applyEvent(running, {
      ...stamp,
      seq: 2,
      kind: "project_work_started",
      projectId: "example-app",
      projectSessionId: "p1",
      request: "Fix it",
    });
    expect(state.steps["s1"]).toEqual([
      { kind: "task", text: "example-app: Fix it", isError: false, id: "p1", chatId: "p1" },
    ]);
  });

  test("a turn runs from the message that starts it, before the engine sends its first step", () => {
    const stamp = { sessionId: "s1", seq: 1, at: "2026-10-18T10:00:00.000Z" };
    const state = applyEvent(emptyLiveState, { ...stamp, kind: "message_received", text: "Hi", origin: "api" });
    expect(state.steps["s1"]).toEqual([]);
    // A batch of messages starts one turn, and each one comes as its own event.
    const later = applyEvent(state, { ...stamp, seq: 2, kind: "message_received", text: "And this", origin: "api" });
    expect(later.steps).toBe(state.steps);
  });

  test("a running turn collects its steps, before any message too", () => {
    const state = run([
      { kind: "tool_started", toolUseId: "t1", name: "Bash", category: "command", summary: "ls" },
      { kind: "text", text: "Done.", messageId: "m1" },
    ]);
    expect(state.steps["s1"]?.map((step) => step.kind)).toEqual(["command", "message"]);
  });

  test("the pieces of a block build its draft, which the block's final text replaces (issue 117)", () => {
    const drafting = run([
      { kind: "text_delta", text: "Here " },
      { kind: "text_delta", text: "is " },
    ]);
    expect(drafting.drafts["s1"]).toBe("Here is ");
    // A turn whose first event is a piece runs too.
    expect(drafting.steps["s1"]).toEqual([]);
    const done = applyEvent(drafting, event({ kind: "text", text: "Here is the answer.", messageId: "m1" }));
    expect(done.drafts).toEqual({});
    expect(done.steps["s1"]?.map((step) => step.text)).toEqual(["Here is the answer."]);
  });

  test("a block that starts again replaces the draft, and a draft of blanks shows nothing", () => {
    const state = run([
      { kind: "text_delta", text: "Hello ", startsBlock: true },
      { kind: "text_delta", text: "Hello world ", startsBlock: true },
    ]);
    expect(state.drafts["s1"]).toBe("Hello world ");
    expect(stepsWithDraft([], "\n ")).toEqual([]);
  });

  test("the end of a turn drops its draft, and an event of another chat keeps it", () => {
    const drafting = run([{ kind: "text_delta", text: "Half " }]);
    expect(applyEvent(drafting, event({ kind: "text", text: "Other.", messageId: "m9" }, "s2")).drafts).toEqual({
      s1: "Half ",
    });
    expect(applyEvent(drafting, event({ kind: "turn_failed", reason: "stopped" })).drafts).toEqual({});
    expect(applyEvent(drafting, event({ kind: "turn_finished", ...finished })).drafts).toEqual({});
  });

  test("a lost history is a note of its turn, never a step, so the whole answer does not hold it (issue 157)", () => {
    const state = run([{ kind: "history_lost" }, { kind: "text", text: "Hi.", messageId: "m1" }]);
    expect(state.steps["s1"]?.map((step) => step.text)).toEqual(["Hi."]);
    expect(state.notes["s1"]).toEqual([historyLostNote]);
  });

  test("a notice is a note of its chat, never a step, so the answer stays the last message", () => {
    const notice = 'Eva could not start the MCP server "google": no uvx';
    const state = run([
      { kind: "text", text: "No calendar today.", messageId: "m1" },
      { kind: "notice", text: notice },
    ]);
    expect(state.steps["s1"]?.map((step) => step.text)).toEqual(["No calendar today."]);
    expect(state.notes["s1"]).toEqual([notice]);
  });

  test("a turn whose first event is a notice runs, so the page shows Stop while it waits (issue 356)", () => {
    const state = run([{ kind: "notice", text: "Another chat runs a turn in this clone." }]);
    expect(state.steps["s1"]).toEqual([]);
    expect(
      run([
        { kind: "text", text: "Hi.", messageId: "m1" },
        { kind: "notice", text: "x" },
      ]).steps["s1"],
    ).toHaveLength(1);
  });

  test("the same notice shows once", () => {
    const state = run([
      { kind: "notice", text: "one" },
      { kind: "notice", text: "one" },
    ]);
    expect(state.notes["s1"]).toEqual(["one"]);
  });

  test("the notes end with their turn, because the stored turn shows them (issue 157)", () => {
    const stamp = { sessionId: "s1", seq: 1, at: "2026-10-18T10:00:00.000Z" };
    const noted = run([{ kind: "notice", text: "one" }]);
    expect(applyEvent(noted, event({ kind: "turn_finished", ...finished })).notes["s1"]).toBeUndefined();
    expect(applyEvent(noted, event({ kind: "turn_failed", reason: "stopped" })).notes["s1"]).toBeUndefined();
    expect(applyEvent(noted, { ...stamp, kind: "session_deleted" }).notes["s1"]).toBeUndefined();
    expect(applyEvent(noted, event({ kind: "turn_failed", reason: "x" }, "s2")).notes["s1"]).toEqual(["one"]);
  });

  test("a usage limit outlives its turn and the next one, until a newer limit or a delete (issue #67)", () => {
    const limit = {
      kind: "usage_limit",
      status: "rejected",
      window: "five_hour",
      usedPercent: 100,
      resetsAt: "2026-10-18T12:00:00.000Z",
    } as const;
    let state = run([limit, { kind: "turn_failed", reason: "limit" }]);
    expect(state.usageLimits["s1"]).toMatchObject({ status: "rejected", window: "five_hour" });
    expect(state.steps["s1"]).toBeUndefined();
    const stamp = { sessionId: "s1", seq: 99, at: "2026-10-18T10:00:00.000Z" };
    state = applyEvent(state, { ...stamp, kind: "message_received", text: "again", origin: "api" });
    expect(state.usageLimits["s1"]?.status).toBe("rejected");
    state = applyEvent(state, event({ ...limit, status: "warning", usedPercent: 90 }));
    expect(state.usageLimits["s1"]?.status).toBe("warning");
    state = applyEvent(state, { ...stamp, kind: "session_deleted" });
    expect(state.usageLimits["s1"]).toBeUndefined();
  });
  test("a task is kept by id with its newest state, and is a step of its turn", () => {
    const state = run([
      { kind: "task_changed", taskId: "k1", description: "look", state: "running" },
      { kind: "task_changed", taskId: "k1", description: "found it", state: "done" },
    ]);
    expect(state.tasks).toEqual({ k1: { description: "found it", state: "done", sessionId: "s1" } });
    expect(state.steps["s1"]).toHaveLength(1);
  });

  test("the end of a turn drops its steps and its tasks, which end with it, and keeps the other sessions", () => {
    let state = run([{ kind: "task_changed", taskId: "k1", description: "look", state: "running" }]);
    state = applyEvent(
      state,
      event({ kind: "task_changed", taskId: "k2", description: "other", state: "running" }, "s2"),
    );
    state = applyEvent(state, event({ kind: "turn_failed", reason: "boom" }));
    expect(state.steps["s1"]).toBeUndefined();
    expect(state.steps["s2"]).toHaveLength(1);
    expect(Object.keys(state.tasks)).toEqual(["k2"]);
  });

  test("a turn that ends after a reload drops the tasks that the core sent", () => {
    let state = withTasks(emptyLiveState, {
      seq: 0,
      tasks: [{ taskId: "k1", sessionId: "s1", description: "look", state: "running" }],
    });
    expect(state.tasks).toEqual({ k1: { description: "look", state: "running", sessionId: "s1" } });
    state = applyEvent(state, event({ kind: "turn_finished", ...finished }));
    expect(state.tasks).toEqual({});
  });

  test("the tasks from the core replace the ones this page knew", () => {
    const state = run([{ kind: "task_changed", taskId: "k1", description: "look", state: "running" }]);
    expect(withTasks(state, { seq: seq + 1, tasks: [] }).tasks).toEqual({});
  });

  test("a snapshot older than a chat's last task event keeps that chat as it is, so an ended task never comes back (lesson 83)", () => {
    const running = { taskId: "k1", sessionId: "s1", description: "look", state: "running" as const };
    const read = seq;
    const state = run([
      { kind: "task_changed", ...running },
      { kind: "turn_finished", ...finished },
    ]);
    expect(withTasks(state, { seq: read + 1, tasks: [running] }).tasks).toEqual({});
  });

  test("a newer event of another chat does not hide the tasks that the page missed", () => {
    const read = seq;
    const state = run([{ kind: "task_changed", taskId: "k2", description: "other", state: "running" }], "s2");
    const missed = { taskId: "k1", sessionId: "s1", description: "look", state: "running" as const };
    expect(withTasks(state, { seq: read, tasks: [missed] }).tasks).toEqual({
      k1: { description: "look", state: "running", sessionId: "s1" },
      k2: { description: "other", state: "running", sessionId: "s2" },
    });
  });

  test("after a reconnect, a snapshot from a restarted Eva counts, though its seq starts again", () => {
    const state = run([{ kind: "task_changed", taskId: "k1", description: "look", state: "running" }]);
    expect(withTasks(forgetTaskEvents(state), { seq: 0, tasks: [] }).tasks).toEqual({});
  });

  test("the end of a turn with no live steps keeps the steps and tasks of the other sessions", () => {
    const state = run(
      [
        { kind: "text", text: "hi", messageId: "m1" },
        { kind: "task_changed", taskId: "k1", description: "look", state: "running" },
      ],
      "s2",
    );
    const after = applyEvent(state, event({ kind: "turn_failed", reason: "boom" }));
    expect(after.steps).toEqual(state.steps);
    expect(after.tasks).toEqual(state.tasks);
  });

  test("an event with no step leaves the state as it was", () => {
    const state = run([{ kind: "text", text: "hi", messageId: "m1" }]);
    expect(applyEvent(state, event({ kind: "session_renamed", title: "x" }))).toBe(state);
    expect(applyEvent(state, event({ kind: "session_seen", seenTurns: 1 }))).toBe(state);
    expect(applyEvent(state, event({ kind: "session_archived", archived: true }))).toBe(state);
    expect(applyEvent(state, event({ kind: "fork_named", name: "Short answer" }))).toBe(state);
    expect(applyEvent(state, event({ kind: "page_pinned", path: ".eva/pages/chart.html" }))).toBe(state);
  });
});

describe("stepsWithDraft", () => {
  test("adds the draft as the last message, and keeps the steps as they are with no draft", () => {
    const steps = run([{ kind: "tool_started", toolUseId: "t1", name: "Read", category: "tool", summary: "a" }]).steps[
      "s1"
    ]!;
    expect(stepsWithDraft(steps, undefined)).toBe(steps);
    expect(stepsWithDraft(steps, "")).toBe(steps);
    expect(stepsWithDraft(steps, "Here is ").map((step) => [step.kind, step.text])).toEqual([
      ["tool", "a"],
      ["message", "Here is "],
    ]);
  });
});

describe("withRunningTurns", () => {
  const firstBlock = { kind: "message" as const, text: "First block.", isError: false, id: "m1" };

  test("a page that missed the events shows the steps that the core kept", () => {
    const state = startRecovery(emptyLiveState, 1);
    const after = withRunningTurns(state, 1, { seq, turns: [{ sessionId: "s1", steps: [firstBlock] }] });
    expect(after.steps).toEqual({ s1: [firstBlock] });
  });

  test("the page keeps its steps while it waits, so the answer does not blink", () => {
    const state = run([{ kind: "text", text: "First block.", messageId: "m1" }]);
    expect(startRecovery(state, 1).steps).toEqual(state.steps);
  });

  test("the snapshot replaces the steps of a turn that ended while the page slept", () => {
    const state = startRecovery(run([{ kind: "text", text: "Old.", messageId: "m0" }]), 1);
    expect(withRunningTurns(state, 1, { seq, turns: [] }).steps).toEqual({});
  });

  test("an event newer than the snapshot, which came first, is applied again on top of it (lesson 83)", () => {
    const read = seq;
    let state = startRecovery(emptyLiveState, 1);
    state = applyEvent(state, event({ kind: "text", text: "Second block.", messageId: "m2" }));
    const after = withRunningTurns(state, 1, { seq: read, turns: [{ sessionId: "s1", steps: [firstBlock] }] });
    expect(after.steps["s1"]?.map((step) => step.text)).toEqual(["First block.", "Second block."]);
  });

  test("an event that the snapshot holds already is not applied twice", () => {
    let state = startRecovery(emptyLiveState, 1);
    state = applyEvent(state, event({ kind: "text", text: "First block.", messageId: "m1" }));
    const after = withRunningTurns(state, 1, { seq, turns: [{ sessionId: "s1", steps: [firstBlock] }] });
    expect(after.steps).toEqual({ s1: [firstBlock] });
  });

  test("a turn end newer than the snapshot keeps the turn ended", () => {
    const read = seq;
    let state = startRecovery(emptyLiveState, 1);
    state = applyEvent(state, event({ kind: "turn_finished", ...finished }));
    const after = withRunningTurns(state, 1, { seq: read, turns: [{ sessionId: "s1", steps: [firstBlock] }] });
    expect(after.steps).toEqual({});
  });

  test("a failed read clears the old steps and keeps the newer events, as before", () => {
    let state = startRecovery(run([{ kind: "text", text: "Old.", messageId: "m0" }]), 1);
    state = applyEvent(state, event({ kind: "text", text: "New.", messageId: "m1" }));
    expect(withRunningTurns(state, 1, null).steps["s1"]?.map((step) => step.text)).toEqual(["New."]);
  });

  test("a newer recovery wins: an older failed read does not wipe the answer that it restored", () => {
    let state = startRecovery(startRecovery(emptyLiveState, 1), 2);
    state = withRunningTurns(state, 2, { seq, turns: [{ sessionId: "s1", steps: [firstBlock] }] });
    expect(withRunningTurns(state, 1, null)).toBe(state);
  });

  test("a newer recovery wins: an older snapshot that comes last changes nothing", () => {
    let state = startRecovery(startRecovery(emptyLiveState, 1), 2);
    state = withRunningTurns(state, 2, { seq, turns: [] });
    expect(withRunningTurns(state, 1, { seq, turns: [{ sessionId: "s1", steps: [firstBlock] }] })).toBe(state);
  });

  test("a newer recovery keeps only its own events, so the events of a restarted Eva's old process go", () => {
    let state = startRecovery(emptyLiveState, 1);
    state = applyEvent(state, { ...event({ kind: "text", text: "Ghost.", messageId: "m9" }), seq: 500 });
    state = startRecovery(state, 2);
    expect(withRunningTurns(state, 2, { seq: 3, turns: [] }).steps).toEqual({});
  });

  test("the page stops keeping events when the newest recovery ends", () => {
    const state = withRunningTurns(startRecovery(emptyLiveState, 1), 1, null);
    expect(state.recovery).toBeNull();
  });

  test("with no recovery, events are not kept", () => {
    const state = run([{ kind: "text", text: "hi", messageId: "m1" }]);
    expect(state.recovery).toBeNull();
  });
});

describe("afterFailedTurnsRead", () => {
  test("an older Eva with no such route ends the recovery with no snapshot, as before", () => {
    let state = startRecovery(run([{ kind: "text", text: "Old.", messageId: "m0" }]), 1);
    state = applyEvent(state, event({ kind: "text", text: "New.", messageId: "m1" }));
    expect(afterFailedTurnsRead(state, 1, { kind: "no_route" })).toEqual(withRunningTurns(state, 1, null));
  });

  test("a slow read keeps the steps of the chats that still run, and stops keeping events", () => {
    let state = run([{ kind: "text", text: "Still working.", messageId: "m0" }], "s1");
    state = startRecovery(state, 1);
    const after = afterFailedTurnsRead(state, 1, { kind: "failed", running: ["s1"] });
    expect(after.steps).toEqual(state.steps);
    expect(after.recovery).toBeNull();
  });

  test("a turn whose end the page missed stops showing as working, and the running chat stays", () => {
    // The page slept through the turn_finished of s1. s2 still runs, with a draft.
    let state = run([{ kind: "text", text: "Done long ago.", messageId: "m0" }], "s1");
    state = applyEvent(state, event({ kind: "text", text: "Working.", messageId: "m1" }, "s2"));
    state = applyEvent(state, event({ kind: "text_delta", text: "Here is " }, "s2"));
    state = startRecovery(state, 1);
    const after = afterFailedTurnsRead(state, 1, { kind: "failed", running: ["s2"] });
    expect(Object.keys(after.steps)).toEqual(["s2"]);
    expect(after.drafts).toEqual({ s2: "Here is " });
  });

  test("with no list of running chats, the page keeps what it knows", () => {
    const state = startRecovery(run([{ kind: "text", text: "Working.", messageId: "m0" }]), 1);
    expect(afterFailedTurnsRead(state, 1, { kind: "failed", running: null }).steps).toEqual(state.steps);
  });

  test("the end of an older recovery changes nothing", () => {
    const state = startRecovery(startRecovery(emptyLiveState, 1), 2);
    expect(afterFailedTurnsRead(state, 1, { kind: "failed", running: [] })).toBe(state);
  });
});

describe("withRunningTurns and drafts", () => {
  test("a page that comes back shows the draft that the core kept, with the newer pieces on top", () => {
    const read = seq;
    let state = startRecovery(run([{ kind: "text_delta", text: "Stale ", startsBlock: true }]), 1);
    state = applyEvent(state, event({ kind: "text_delta", text: "so far " }));
    const after = withRunningTurns(state, 1, { seq: read, turns: [{ sessionId: "s1", steps: [], draft: "Here is " }] });
    expect(after.drafts).toEqual({ s1: "Here is so far " });
  });

  test("an older Eva sends no draft, so the page keeps only the newer pieces", () => {
    let state = startRecovery(run([{ kind: "text_delta", text: "Stale " }]), 1);
    state = applyEvent(state, event({ kind: "text_delta", text: "new " }));
    expect(withRunningTurns(state, 1, null).drafts).toEqual({ s1: "new " });
    expect(
      withRunningTurns(startRecovery(emptyLiveState, 2), 2, { seq, turns: [{ sessionId: "s1", steps: [] }] }).drafts,
    ).toEqual({});
  });
});

describe("the messages of the running turns (#804)", () => {
  const message = {
    userText: "Update my vault",
    fromEva: false,
    personText: null,
    projectReports: [],
    turnIndex: 0,
    clientIds: [],
  } as const;
  const next = { ...message, userText: "And this", turnIndex: 1 };
  const stamp = { sessionId: "s1", at: "2026-10-18T10:00:00.000Z" };
  function started(state: LiveState, turn: typeof message | typeof next, sessionId = "s1"): LiveState {
    seq += 1;
    return applyEvent(state, { ...stamp, sessionId, seq, kind: "turn_started", message: turn });
  }

  test("the turn start brings the message, and the chat runs from then", () => {
    const state = started(emptyLiveState, message);
    expect(state.messages).toMatchObject({ s1: [message] });
    expect(state.steps).toEqual({ s1: [] });
  });

  test("the message outlives the turn end, so it does not blink before the stored turn arrives", () => {
    const state = started(emptyLiveState, message);
    expect(applyEvent(state, event({ kind: "turn_finished", ...finished })).messages).toMatchObject({ s1: [message] });
    seq += 1;
    expect(applyEvent(state, { ...stamp, seq, kind: "session_deleted" }).messages).toEqual({});
  });

  test("a turn that starts before the list brings the one before keeps both messages, in order", () => {
    let state = started(emptyLiveState, message);
    state = applyEvent(state, event({ kind: "turn_finished", ...finished }));
    state = started(state, next);
    expect(state.messages).toMatchObject({ s1: [message, next] });
  });

  test("a turn start replaces a message of the same or a later turn, and keeps only a few older ones", () => {
    let state = started(started(emptyLiveState, message), next);
    // A turn that stored nothing, such as one that Eva lost in a restart, gives its index to the next turn.
    state = started(state, { ...next, userText: "Again" });
    expect(state.messages["s1"]?.map((turn) => turn.userText)).toEqual(["Update my vault", "Again"]);
    for (let index = 2; index < 12; index += 1) state = started(state, { ...message, turnIndex: index });
    expect(state.messages["s1"]?.length).toBeLessThanOrEqual(5);
    expect(state.messages["s1"]?.at(-1)?.turnIndex).toBe(11);
  });

  test("each chat keeps its own messages, so a branch never shows another branch's message", () => {
    const state = started(started(emptyLiveState, message), next, "fork");
    expect(state.messages).toMatchObject({ s1: [message], fork: [next] });
  });

  test("a page that missed the turn start reads the message from the snapshot", () => {
    const state = startRecovery(emptyLiveState, 1);
    const after = withRunningTurns(state, 1, { seq, turns: [{ sessionId: "s1", steps: [], message }] });
    expect(after.messages).toMatchObject({ s1: [message] });
    expect(after.steps).toEqual({ s1: [] });
  });

  test("a turn start newer than the snapshot comes after the snapshot's message", () => {
    const read = seq;
    const state = started(startRecovery(emptyLiveState, 1), next);
    const after = withRunningTurns(state, 1, { seq: read, turns: [{ sessionId: "s1", steps: [], message }] });
    expect(after.messages).toMatchObject({ s1: [message, next] });
  });

  test("a snapshot keeps the messages whose stored turn has not come, beside the core's own", () => {
    // The page reads the running turns at each tab focus. Turn 0 ended, and the list has not brought it.
    const known = startRecovery(started(emptyLiveState, message), 1);
    expect(withRunningTurns(known, 1, { seq, turns: [] }).messages).toMatchObject({ s1: [message] });
    const after = withRunningTurns(known, 1, { seq, turns: [{ sessionId: "s1", steps: [], message: next }] });
    expect(after.messages).toMatchObject({ s1: [message, next] });
  });

  test("after an Eva restart the snapshot drops the messages of turns that the restart lost", () => {
    const known = startRecovery(started(emptyLiveState, message), 1);
    // Eva counts the events from 1 again after a restart, so the snapshot is older than the events seen.
    const restarted = withRunningTurns(known, 1, { seq: 1, turns: [] });
    expect(restarted.messages).toEqual({});
    // The next snapshot of the new Eva is no restart.
    const later = withRunningTurns(started(startRecovery(restarted, 2), next), 2, { seq: 2, turns: [] });
    expect(later.messages).toMatchObject({ s1: [next] });
  });

  test("an older Eva sends no message in the snapshot: the page shows none, with no error", () => {
    const after = withRunningTurns(startRecovery(emptyLiveState, 1), 1, {
      seq,
      turns: [{ sessionId: "s1", steps: [] }],
    });
    expect(after.messages).toEqual({});
    expect(after.steps).toEqual({ s1: [] });
  });

  test("a failed read keeps the messages that the page knows", () => {
    const known = startRecovery(started(emptyLiveState, message), 1);
    expect(withRunningTurns(known, 1, null).messages).toMatchObject({ s1: [message] });
  });
});

describe("the steps of an ended turn", () => {
  test("a turn end keeps its last steps, with its draft, until the stored turn takes their place", () => {
    // The last text and the turn end can come in one batch, so the page never renders the steps before the end.
    const state = run([
      { kind: "text", text: "First.", messageId: "m1" },
      { kind: "text_delta", text: "Half " },
      { kind: "turn_failed", reason: "stopped" },
    ]);
    expect(state.steps["s1"]).toBeUndefined();
    expect(state.endedSteps["s1"]?.map((step) => step.text)).toEqual(["First.", "Half "]);
  });

  test("an event of another chat keeps them, and a delete drops them", () => {
    const ended = run([
      { kind: "text", text: "Done.", messageId: "m1" },
      { kind: "turn_finished", ...finished },
    ]);
    const other = applyEvent(ended, event({ kind: "turn_finished", ...finished }, "s2"));
    expect(other.endedSteps["s1"]?.map((step) => step.text)).toEqual(["Done."]);
    const stamp = { sessionId: "s1", seq: 99, at: "2026-10-18T10:00:00.000Z" };
    expect(applyEvent(ended, { ...stamp, kind: "session_deleted" }).endedSteps).toEqual({});
  });
});

describe("the steps of an ended turn, at the next turn", () => {
  test("a new turn drops them, so a missed end never shows the answer before it", () => {
    const ended = run([
      { kind: "text", text: "Old.", messageId: "m1" },
      { kind: "turn_finished", ...finished },
    ]);
    const stamp = { sessionId: "s1", seq: 99, at: "2026-10-18T10:00:00.000Z" };
    const next = applyEvent(ended, { ...stamp, kind: "message_received", text: "Again", origin: "api" });
    expect(next.endedSteps).toEqual({});
  });

  test("a turn that ends with no step keeps nothing, so no empty answer shows", () => {
    const stamp = { sessionId: "s1", seq: 99, at: "2026-10-18T10:00:00.000Z" };
    const started = applyEvent(emptyLiveState, { ...stamp, kind: "message_received", text: "Hi", origin: "api" });
    expect(applyEvent(started, event({ kind: "turn_failed", reason: "stopped" })).endedSteps).toEqual({});
  });
});
