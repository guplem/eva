import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import { StepDetailsStore } from "../../../../src/core/sessions/step-details-store.ts";
import type { EngineEventPayload, SessionEvent } from "../../../../src/shared/events.ts";
import { maxDetailLength, maxTurnDetailLength } from "../../../../src/shared/tool-details.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import {
  waitUntil,
  newAssistantSession,
  type ManagerOverrides,
  createPreparer,
  createSessionManager,
} from "./session-manager-support.ts";

let folder: string;
let events: SessionEvent[];
let followUps: (string | null)[];
/** The next work after a turn throws this error once, such as a vault save that breaks. */
let afterTurnError: Error | null;
let logged: string[];

const preparer = createPreparer(() => {
  const error = afterTurnError;
  afterTurnError = null;
  return error === null ? Promise.resolve(followUps.shift() ?? null) : Promise.reject(error);
});

function createManager(engine: FakeEngine, overrides: ManagerOverrides = {}): SessionManager {
  return createSessionManager(
    { folder, preparer, onEvent: (event) => events.push(event), onLog: (line) => logged.push(line) },
    engine,
    overrides,
  );
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-sessions-"));
  events = [];
  followUps = [];
  afterTurnError = null;
  logged = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("a conversation", () => {
  test("the first turn starts a new engine session with the id Eva chose (lesson 44)", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Hello there, Eva", "api");

    const record = manager.get(sessionId);
    expect(engine.requests[0]?.history).toEqual({ kind: "new", engineSessionId: record.engineSessionId });
    expect(engine.requests[0]?.appendSystemPrompt).toBe("You are Eva.");
    expect(record.title).toBe("Hello there, Eva");
    expect(record.turns).toEqual([
      {
        userText: "Hello there, Eva",
        fromEva: false,
        projectReports: [],
        personText: null,
        answerText: "answer 1",
        toolCount: 0,
        commandCount: 0,
        taskCount: 0,
        steps: [{ kind: "message", text: "answer 1", isError: false, id: `${record.engineSessionId}:answer 1` }],
        omittedSteps: 0,
        notes: [],
        contextTokens: 15,
        contextWindow: 200_000,
        model: "claude-opus-5-5",
        modelAlias: "opus",
        failure: null,
        lastMessageId: `${record.engineSessionId}:answer 1`,
        at: "2026-10-14T12:00:00.000Z",
        startSnapshot: null,
        endSnapshot: null,
      },
    ]);
  });

  test("a turn keeps its steps in order, with the last message in full and a failed tool marked", async () => {
    const long = "y".repeat(300);
    const manager = createManager(
      new FakeEngine((request) => [
        { kind: "text", text: long, messageId: "m1" },
        { kind: "tool_started", toolUseId: "t1", name: "Bash", category: "command", summary: "npm test" },
        { kind: "tool_finished", toolUseId: "t1", isError: true },
        { kind: "task_changed", taskId: "k1", description: "look", state: "running" },
        ...FakeEngine.answer(request, long),
      ]),
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Run the tests.");
    const steps = manager.get(sessionId).turns[0]?.steps ?? [];
    expect(steps.map((step) => [step.kind, step.text.length, step.isError])).toEqual([
      ["message", 200, false],
      ["command", 8, true],
      ["task", 4, false],
      ["message", 300, false],
    ]);
  });

  test("a tool step's whole input and output are redacted, sent, and kept apart from the session list", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value-123");
    const output = `token the-secret-value-123 ${"z".repeat(5000)}`;
    const manager = createManager(
      new FakeEngine((request) => [
        {
          kind: "tool_started",
          toolUseId: "t1",
          name: "Read",
          category: "tool",
          summary: "Read x",
          input: '{\n  "x": 1\n}',
        },
        { kind: "tool_finished", toolUseId: "t1", isError: false, output },
        ...FakeEngine.answer(request, "Done."),
      ]),
      { redactor },
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Read it.");
    const redacted = output.replace("the-secret-value-123", "[redacted]");
    expect(events.find((event) => event.kind === "tool_finished")).toMatchObject({ output: redacted });
    expect(manager.get(sessionId).turns[0]?.steps[0]).toEqual({
      kind: "tool",
      text: "Read x",
      isError: false,
      id: "t1",
    });
    expect(manager.stepDetail(sessionId, "t1")).toEqual({ input: '{\n  "x": 1\n}', output: redacted });
    manager.delete(sessionId);
    expect(new StepDetailsStore(join(folder, "step-details")).get(sessionId, "t1")).toBeNull();
  });

  test("a secret with a quote or a new line is redacted in a tool's JSON input too", async () => {
    const redactor = new Redactor();
    const secret = 'line-one-of-the-key\nline "two" of the key';
    redactor.addSecret(secret);
    const manager = createManager(
      new FakeEngine((request) => [
        {
          kind: "tool_started",
          toolUseId: "t1",
          name: "Write",
          category: "tool",
          summary: "Write key.pem",
          input: JSON.stringify({ file_path: "key.pem", content: secret }, null, 2),
        },
        ...FakeEngine.answer(request, "Done."),
      ]),
      { redactor },
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Write the key.");
    const sent = events.find((event) => event.kind === "tool_started");
    expect(sent).toMatchObject({ input: JSON.stringify({ file_path: "key.pem", content: "[redacted]" }, null, 2) });
  });

  test("a turn keeps whole details only up to its budget, so a long turn cannot fill the memory", async () => {
    const big = "b".repeat(maxDetailLength);
    const tools = Array.from({ length: 8 }, (_, index) => [
      { kind: "tool_started", toolUseId: `t${String(index)}`, name: "Read", category: "tool", summary: "Read x" },
      { kind: "tool_finished", toolUseId: `t${String(index)}`, isError: false, output: big },
    ]).flat() as EngineEventPayload[];
    const manager = createManager(new FakeEngine((request) => [...tools, ...FakeEngine.answer(request, "Done.")]));
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Read them all.");
    const kept = events.filter((event) => event.kind === "tool_finished" && event.output !== undefined);
    expect(kept).toHaveLength(maxTurnDetailLength / maxDetailLength);
    expect(manager.stepDetail(sessionId, "t7")).toBeNull();
  });

  test("a turn keeps its activity: every tool, the commands among them, and its background tasks", async () => {
    const manager = createManager(
      new FakeEngine((request) => [
        { kind: "tool_started", toolUseId: "t1", name: "Bash", category: "command", summary: "ls" },
        { kind: "tool_started", toolUseId: "t2", name: "Agent", category: "tool", summary: "Agent look" },
        { kind: "task_changed", taskId: "k1", description: "look", state: "running" },
        { kind: "task_changed", taskId: "k1", description: "look", state: "done" },
        { kind: "task_changed", taskId: "k2", description: "npm test", state: "running" },
        ...FakeEngine.answer(request, "done"),
      ]),
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Look around.");
    expect(manager.get(sessionId).turns[0]).toMatchObject({ toolCount: 2, commandCount: 1, taskCount: 2 });
  });

  test("project work that a turn starts is a task of that turn, with its Project chat, so the answer can open it", async () => {
    let manager: SessionManager | null = null;
    let sessionId = "";
    manager = createManager(
      new FakeEngine(async function* (request) {
        await Promise.resolve();
        // `eva work` runs in the turn's shell and reaches the core while the turn runs.
        manager?.announceProjectWork(sessionId, {
          projectId: "example-app",
          projectSessionId: "p1",
          request: "Fix it",
        });
        yield* FakeEngine.answer(request, "Started.");
      }),
    );
    sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Fix example-app.");
    const turn = manager.get(sessionId).turns[0];
    expect(turn?.taskCount).toBe(1);
    expect(turn?.steps).toContainEqual({
      kind: "task",
      text: "example-app: Fix it",
      isError: false,
      id: "p1",
      chatId: "p1",
    });
  });

  test("project work outside a turn, such as from the terminal, adds no task to a later turn", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    manager.announceProjectWork(sessionId, { projectId: "example-app", projectSessionId: "p1", request: "Fix it" });
    await manager.send(sessionId, "Hi.");
    expect(manager.get(sessionId).turns[0]).toMatchObject({
      taskCount: 0,
      steps: [expect.objectContaining({ kind: "message" })],
    });
  });

  test("a fixed title, such as a schedule's name, stays after the first turn", async () => {
    const manager = createManager(new FakeEngine());
    const { id } = manager.createSession({
      mode: "assistant",
      engine: "claude-code",
      model: "opus",
      startFolder: "/vault",
      source: "schedule",
      title: "Morning",
    });
    await manager.send(id, "Plan my day.");
    expect(manager.get(id).title).toBe("Morning");
  });

  test("the next turn continues the same engine session", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    await manager.send(sessionId, "two");
    expect(engine.requests[1]?.history).toEqual({
      kind: "continue",
      engineSessionId: manager.get(sessionId).engineSessionId,
    });
  });

  test("events carry the session id and a growing sequence number", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    expect(events.map((event) => [event.kind, event.sessionId])).toEqual([
      // The first message names the chat at once (#1288).
      ["session_renamed", sessionId],
      ["message_received", sessionId],
      ["turn_started", sessionId],
      ["text", sessionId],
      ["turn_finished", sessionId],
    ]);
    expect(events[2]!.seq).toBeGreaterThan(events[1]!.seq);
  });

  test("each message of a turn tells the front ends where it came from, redacted (lesson 95)", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value-123");
    const manager = createManager(new FakeEngine(), { redactor });
    const sessionId = newAssistantSession(manager);
    const first = manager.send(sessionId, "from the phone", "telegram");
    const second = manager.send(sessionId, "the key is the-secret-value-123");
    await Promise.all([first, second]);
    expect(events.map((event) => event.kind)).toEqual([
      "session_renamed",
      "message_received",
      "message_received",
      "turn_started",
      "text",
      "turn_finished",
    ]);
    expect(events.slice(1, 3)).toMatchObject([
      { sessionId, text: "from the phone", origin: "telegram" },
      { sessionId, text: "the key is [redacted]", origin: "eva" },
    ]);
  });

  const startedAt = "2026-10-14T12:00:00.000Z";
  test("a turn starts with its whole message, as its stored turn will show it, redacted (#804)", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value-123");
    const manager = createManager(new FakeEngine(), { redactor });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "first", "api");
    await Promise.all([
      manager.send(sessionId, "from the phone", "telegram"),
      manager.send(sessionId, "the key is the-secret-value-123", "api", { clientId: "page-1" }),
    ]);
    const started = events.flatMap((event) => (event.kind === "turn_started" ? [event.message] : []));
    expect(started).toEqual([
      {
        userText: "first",
        fromEva: false,
        personText: null,
        projectReports: [],
        turnIndex: 0,
        clientIds: [],
        startedAt,
      },
      {
        userText: "from the phone\n\nthe key is [redacted]",
        fromEva: false,
        personText: null,
        projectReports: [],
        turnIndex: 1,
        clientIds: ["page-1"],
        startedAt,
      },
    ]);
    // The event comes first, so a front end shows the message before any step of its answer.
    expect(events.find((event) => event.kind !== "message_received" && event.kind !== "session_renamed")?.kind).toBe(
      "turn_started",
    );
    const stored = manager.get(sessionId).turns[1];
    expect(started[1]).toMatchObject({ userText: stored?.userText, fromEva: stored?.fromEva });
  });

  test("a message whose client id came already runs once, so a page can send it again (#945)", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    await Promise.all([
      manager.send(sessionId, "lost answer", "api", { clientId: "page-1" }),
      manager.send(sessionId, "lost answer", "api", { clientId: "page-1" }),
    ]);
    // A try after the turn ended is a repeat too.
    await manager.send(sessionId, "lost answer", "api", { clientId: "page-1" });
    expect(manager.get(sessionId).turns.map((turn) => turn.userText)).toEqual(["lost answer"]);
    expect(manager.startedClientId(sessionId, "page-1")).toBe(true);
    expect(manager.startedClientId(sessionId, "page-2")).toBe(false);
    // Another chat keeps its own ids.
    const other = newAssistantSession(manager);
    await manager.send(other, "lost answer", "api", { clientId: "page-1" });
    expect(manager.get(other).turns).toHaveLength(1);
  });

  test("a client id that waits in line behind a running turn has started no turn yet (#945)", async () => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const manager = createManager(
      new FakeEngine(async function* (request) {
        await released;
        yield* FakeEngine.answer(request, "done");
      }),
    );
    const sessionId = newAssistantSession(manager);
    const first = manager.send(sessionId, "first", "api", { clientId: "page-1" });
    await waitUntil(() => events.some((event) => event.kind === "turn_started"));
    const queued = manager.send(sessionId, "queued", "api", { clientId: "page-2" });
    try {
      expect(manager.startedClientId(sessionId, "page-1")).toBe(true);
      // No turn shows the queued message yet, so a page must keep showing its own copy.
      expect(manager.startedClientId(sessionId, "page-2")).toBe(false);
    } finally {
      release();
      await Promise.all([first, queued]);
    }
    expect(manager.startedClientId(sessionId, "page-2")).toBe(true);
  });

  test("a message that waits behind a running turn can be taken back, and Eva never runs it (#1341)", async () => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const manager = createManager(
      new FakeEngine(async function* (request) {
        await released;
        yield* FakeEngine.answer(request, "done");
      }),
    );
    const sessionId = newAssistantSession(manager);
    const first = manager.send(sessionId, "first", "api", { clientId: "page-1" });
    await waitUntil(() => events.some((event) => event.kind === "turn_started"));
    const kept = manager.send(sessionId, "kept", "api", { clientId: "page-2" });
    const taken = manager.send(sessionId, "taken", "api", { clientId: "page-3" });
    try {
      // The running turn already has its message, so it stays.
      expect(manager.withdraw(sessionId, "page-1")).toBe(false);
      // A message that Eva never got, such as before a restart, never runs, so it counts as taken back.
      expect(manager.withdraw(sessionId, "unknown")).toBe(true);
      // A copy of it that arrives late runs nothing either.
      expect(manager.knowsClientId(sessionId, "unknown")).toBe(true);
      await manager.send(sessionId, "late copy", "api", { clientId: "unknown" });
      expect(manager.withdraw(sessionId, "page-3")).toBe(true);
      // A page whose answer got lost taps again, and the message is still taken back.
      expect(manager.withdraw(sessionId, "page-3")).toBe(true);
      // A late copy of the taken-back send, such as from a page that tries again, runs nothing.
      expect(manager.knowsClientId(sessionId, "page-3")).toBe(true);
      void manager.send(sessionId, "taken", "api", { clientId: "page-3" });
    } finally {
      release();
      await Promise.all([first, kept, taken]);
    }
    expect(manager.get(sessionId).turns.map((turn) => turn.userText)).toEqual(["first", "kept"]);
    expect(manager.isActive(sessionId)).toBe(false);
  });

  test("a turn of only a taken-back message never runs (#1341)", async () => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const manager = createManager(
      new FakeEngine(async function* (request) {
        await released;
        yield* FakeEngine.answer(request, "done");
      }),
    );
    const sessionId = newAssistantSession(manager);
    const first = manager.send(sessionId, "first", "api");
    await waitUntil(() => events.some((event) => event.kind === "turn_started"));
    const taken = manager.send(sessionId, "taken", "api", { clientId: "page-1" });
    expect(manager.withdraw(sessionId, "page-1")).toBe(true);
    // The send of a taken-back message ends at once: no turn will carry it.
    await taken;
    release();
    await first;
    expect(manager.get(sessionId).turns.map((turn) => turn.userText)).toEqual(["first"]);
    expect(manager.isActive(sessionId)).toBe(false);
  });

  test("the turn start keeps a result and the person's words apart, as the stored turn does (#804)", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    const report = {
      projectId: "example-app",
      projectTitle: "Example app",
      projectSessionId: "p1",
      request: "Fix it.",
      clone: "clone-0",
      repositories: [],
      failed: false,
      result: "Fixed it.",
      resultCut: false,
    };
    await Promise.all([
      manager.send(sessionId, "[Project work finished: example-app]", "eva", { projectReport: report }),
      manager.send(sessionId, "and a question", "telegram"),
    ]);
    const started = events.find((event) => event.kind === "turn_started");
    const stored = manager.get(sessionId).turns[0];
    expect(started).toMatchObject({
      message: {
        userText: stored?.userText,
        fromEva: false,
        personText: "and a question",
        projectReports: [report],
      },
    });
  });

  test("a retry starts with the person's words as the person's, in its own branch (#804)", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one", "api");
    events.length = 0;
    const retry = await manager.retry(sessionId, 0);
    await waitUntil(() => !manager.isActive(retry.id));
    const started = events.find((event) => event.kind === "turn_started");
    expect(started).toMatchObject({
      sessionId: retry.id,
      message: { userText: "one", fromEva: false, turnIndex: 0, clientIds: [] },
    });
  });

  test("a message sent during a turn is told when its own turn starts, after the turn before (lesson 114)", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const manager = createManager(
      new FakeEngine(async function* (request, turnNumber) {
        if (turnNumber === 1) await held;
        yield* FakeEngine.answer(request, `answer ${String(turnNumber)}`);
      }),
    );
    const sessionId = newAssistantSession(manager);
    const first = manager.send(sessionId, "one", "telegram");
    for (let attempt = 0; attempt < 200 && !manager.isBusy(sessionId); attempt += 1) await Bun.sleep(5);
    const second = manager.send(sessionId, "two", "api");
    release();
    await Promise.all([first, second]);
    expect(events.map((event) => (event.kind === "message_received" ? `message ${event.text}` : event.kind))).toEqual([
      "session_renamed",
      "message one",
      "turn_started",
      "text",
      "turn_finished",
      // Telegram showed the first answer.
      "session_seen",
      "message two",
      "turn_started",
      "text",
      "turn_finished",
    ]);
  });

  test("messages sent close together share one turn (lesson 51)", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await Promise.all([manager.send(sessionId, "first part"), manager.send(sessionId, "second part")]);
    expect(engine.requests.map((request) => request.prompt)).toEqual(["first part\n\nsecond part"]);
  });

  test("a message sent during a running turn waits and joins the next turn (lesson 114)", async () => {
    let release: () => void = () => undefined;
    const engine = new FakeEngine(async function* (request, turnNumber) {
      if (turnNumber === 1) await new Promise<void>((resolve) => (release = resolve));
      yield* FakeEngine.answer(request, `answer ${String(turnNumber)}`);
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    const firstTurn = manager.send(sessionId, "first");
    while (engine.requests.length === 0) await Bun.sleep(5);
    expect(manager.isBusy(sessionId)).toBe(true);
    const secondTurn = manager.send(sessionId, "second");
    const thirdTurn = manager.send(sessionId, "third");
    release();
    await Promise.all([firstTurn, secondTurn, thirdTurn]);
    expect(engine.requests.map((request) => request.prompt)).toEqual(["first", "second\n\nthird"]);
  });

  test("a turn runs until its end event, though the chat stays busy for the work after the turn", async () => {
    let release: () => void = () => undefined;
    const engine = new FakeEngine(async function* (request) {
      await new Promise<void>((resolve) => (release = resolve));
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    // A front end reads the list again on the end event, so the list must say the turn ended.
    const atEnd: boolean[] = [];
    manager.subscribe((event) => {
      if (event.kind === "turn_finished") atEnd.push(manager.isTurnRunning(sessionId), manager.isBusy(sessionId));
    });
    expect(manager.isTurnRunning(sessionId)).toBe(false);
    const turn = manager.send(sessionId, "go");
    await waitUntil(() => engine.requests.length > 0);
    expect(manager.isTurnRunning(sessionId)).toBe(true);
    release();
    await turn;
    expect(atEnd).toEqual([false, true]);
    expect(manager.isTurnRunning(sessionId)).toBe(false);
  });

  test("a chat with a gathered message is active before its turn starts, so an update waits (lesson 92)", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    expect(manager.isActive(sessionId)).toBe(false);
    const turn = manager.send(sessionId, "hello");
    expect(manager.isBusy(sessionId)).toBe(false);
    expect(manager.isActive(sessionId)).toBe(true);
    await turn;
    expect(manager.isActive(sessionId)).toBe(false);
  });

  test("an unknown session is an EvaError", () => {
    const manager = createManager(new FakeEngine());
    expect(() => manager.get("missing")).toThrow();
    const error: unknown = (() => {
      try {
        manager.get("missing");
        return undefined;
      } catch (caught) {
        return caught;
      }
    })();
    expect(isEvaError(error, "session_not_found")).toBe(true);
  });
});
