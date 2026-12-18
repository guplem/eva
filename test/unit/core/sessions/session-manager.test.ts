import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertPinnable,
  SessionManager,
  type BranchNameRequest,
  type ChatNaming,
  type ChatDefaults,
  type SessionManagerOptions,
  type TurnPreparer,
} from "../../../../src/core/sessions/session-manager.ts";
import { SessionStore, type SessionRecord } from "../../../../src/core/sessions/session-store.ts";
import { StepDetailsStore } from "../../../../src/core/sessions/step-details-store.ts";
import type { EngineEventPayload, SessionEvent } from "../../../../src/shared/events.ts";
import { maxDetailLength, maxTurnDetailLength } from "../../../../src/shared/tool-details.ts";
import { EvaError, isEvaError } from "../../../../src/shared/errors.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";
import { historyLostNote } from "../../../../src/shared/turn-steps.ts";
import type { ContextPart, EngineContextInput } from "../../../../src/shared/chat-context.ts";
import { defaultOutwardActionLevels, type OutwardActionLevels } from "../../../../src/shared/outward-actions.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";

let folder: string;
let events: SessionEvent[];
let followUps: (string | null)[];
/** The next work after a turn throws this error once, such as a vault save that breaks. */
let afterTurnError: Error | null;
let logged: string[];

const preparer: TurnPreparer = {
  prepare: (session) =>
    Promise.resolve({
      startFolder: session.startFolder,
      projectFolder: null,
      appendSystemPrompt: session.mode === "assistant" ? "You are Eva." : null,
      messagePrefix: null,
      pluginFolders: [],
      mcpServers: {},
      trusted: true,
      harnessMemory: true,
      folderHooks: true,
      fileWall: null,
      environment: { PATH: "/bin" },
    }),
  afterTurn: () => {
    const error = afterTurnError;
    afterTurnError = null;
    return error === null ? Promise.resolve(followUps.shift() ?? null) : Promise.reject(error);
  },
};

function createManager(
  engine: FakeEngine,
  overrides: {
    permissionTimeoutMs?: number;
    /** Null: no limit, the default of a new instance. */
    questionTimeoutMs?: number | null;
    redactor?: Redactor;
    turnTimeoutMs?: number;
    turnCapMs?: number;
    scheduledAnswerMarginMs?: number;
    chatNaming?: SessionManagerOptions["chatNaming"];
    chatDefaults?: SessionManagerOptions["chatDefaults"];
    outwardActionLevels?: SessionManagerOptions["outwardActionLevels"];
    /** Where the ids start, so a second manager on the same store makes new ones. */
    firstId?: number;
    /** The preparer of Project chats; without one, the same as for Assistant chats. */
    projectPreparer?: TurnPreparer;
    /** The preparer of specialist chats; without one, the same as for Assistant chats. */
    specialistPreparer?: TurnPreparer;
  } = {},
): SessionManager {
  let nextId = overrides.firstId ?? 0;
  const manager = new SessionManager({
    engines: [engine],
    store: new SessionStore(join(folder, "sessions.json"), { now: () => new Date("2026-10-14T12:00:00Z") }),
    preparers: {
      assistant: preparer,
      project: overrides.projectPreparer ?? preparer,
      specialist: overrides.specialistPreparer ?? preparer,
    },
    stepDetails: new StepDetailsStore(join(folder, "step-details")),
    now: () => new Date("2026-10-14T12:00:00Z"),
    newId: () => {
      nextId += 1;
      return `id-${String(nextId)}`;
    },
    redactor: overrides.redactor ?? new Redactor(),
    gatherMs: 5,
    answerTimeouts: () => ({
      permissionMs: overrides.permissionTimeoutMs ?? 1_000,
      questionMs: overrides.questionTimeoutMs ?? null,
    }),
    turnTimeoutMs: overrides.turnTimeoutMs ?? 30_000,
    turnCapMs: overrides.turnCapMs ?? 60_000,
    ...(overrides.scheduledAnswerMarginMs === undefined
      ? {}
      : { scheduledAnswerMarginMs: overrides.scheduledAnswerMarginMs }),
    ...(overrides.chatNaming === undefined ? {} : { chatNaming: overrides.chatNaming }),
    ...(overrides.chatDefaults === undefined ? {} : { chatDefaults: overrides.chatDefaults }),
    ...(overrides.outwardActionLevels === undefined ? {} : { outwardActionLevels: overrides.outwardActionLevels }),
    logger: { log: (level, message, details) => logged.push(`${level} ${message} ${JSON.stringify(details)}`) },
  });
  manager.subscribe((event) => events.push(event));
  return manager;
}

/** Polls with a deadline, so a regression fails fast instead of holding a turn open. */
async function waitUntil(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("The condition never came true.");
    await Bun.sleep(5);
  }
}

function newAssistantSession(manager: SessionManager): string {
  return manager.createSession({
    mode: "assistant",
    engine: "claude-code",
    model: "opus",
    startFolder: "/vault",
    source: "cli",
  }).id;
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

describe("models (lesson 41)", () => {
  test("a chat's model goes to each turn, and changes between turns (#545)", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    expect(manager.setModel(sessionId, "haiku").modelAlias).toBe("haiku");
    await manager.send(sessionId, "one");
    expect(manager.setModel(sessionId, "opus").modelAlias).toBe("opus");
    await manager.send(sessionId, "two");
    expect(engine.requests.map((request) => request.model)).toEqual(["haiku", "opus"]);
    // Each turn keeps the model it ran with, so a front end never names the old model as the new one.
    expect(manager.get(sessionId).turns.map((turn) => turn.modelAlias)).toEqual(["haiku", "opus"]);
    // The second turn continues the same engine session: only the model changed.
    expect(engine.requests[1]?.history.kind).not.toBe("new");
    // The engine learns the tier of the turn before, so it can say when it cannot change the model (#552).
    expect(engine.requests.map((request) => request.previousModel)).toEqual([undefined, "haiku"]);
  });

  test("a chat's effort goes to each turn, and changes between turns (#419)", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    expect(manager.setEffort(sessionId, "low").effort).toBe("low");
    await manager.send(sessionId, "one");
    expect(manager.setEffort(sessionId, "max").effort).toBe("max");
    await manager.send(sessionId, "two");
    expect(engine.requests.map((request) => request.effort)).toEqual(["low", "max"]);
  });

  test("a new chat with no model or effort takes them from the settings, read at each new chat (#550)", () => {
    let defaults: ChatDefaults = { model: "sonnet", effort: "high" };
    const manager = createManager(new FakeEngine(), { chatDefaults: () => defaults });
    const input = { mode: "assistant", engine: "claude-code", startFolder: "/vault", source: "web" } as const;
    expect(manager.createSession(input)).toMatchObject({ modelAlias: "sonnet", effort: "high" });
    defaults = { model: "haiku", effort: "low" };
    expect(manager.createSession(input)).toMatchObject({ modelAlias: "haiku", effort: "low" });
    expect(manager.createSession({ ...input, model: "opus", effort: "max" })).toMatchObject({
      modelAlias: "opus",
      effort: "max",
    });
  });

  test("a new chat takes the defaults of its mode (#1261)", () => {
    const manager = createManager(new FakeEngine(), {
      chatDefaults: (mode) =>
        mode === "project" ? { model: "opus", effort: "high" } : { model: "sonnet", effort: "low" },
    });
    const input = { engine: "claude-code", startFolder: "/vault", source: "web" } as const;
    expect(manager.createSession({ ...input, mode: "assistant" })).toMatchObject({
      modelAlias: "sonnet",
      effort: "low",
    });
    expect(manager.createSession({ ...input, mode: "project", startFolder: "/clone" })).toMatchObject({
      modelAlias: "opus",
      effort: "high",
    });
  });

  test("Claude Code's Fast model gets no effort level, and the chat keeps its choice (#550)", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = manager.createSession({
      mode: "assistant",
      engine: "claude-code",
      model: "haiku",
      effort: "high",
      startFolder: "/vault",
      source: "web",
    }).id;
    await manager.send(sessionId, "hi");
    expect(engine.requests[0]?.effort).toBeNull();
    expect(manager.get(sessionId).effort).toBe("high");
  });

  test("a chat's engine is chosen before its first message, and fixed after it", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = manager.createSession({
      mode: "assistant",
      engine: "pi",
      model: "opus",
      startFolder: "/vault",
      source: "web",
    }).id;
    expect(manager.setEngine(sessionId, "claude-code").engine).toBe("claude-code");
    await manager.send(sessionId, "hi");
    expect(engine.requests).toHaveLength(1);
    expect(() => manager.setEngine(sessionId, "claude-code")).toThrow("before its first message");
  });

  test("the engine of a chat must be on this machine", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    const error: unknown = (() => {
      try {
        manager.setEngine(sessionId, "pi");
        return undefined;
      } catch (caught) {
        return caught;
      }
    })();
    expect(isEvaError(error, "engine_failed")).toBe(true);
    expect(manager.get(sessionId).engine).toBe("claude-code");
  });

  test("a fork keeps the engine of its chat, because it continues the chat's engine session", async () => {
    const manager = createManager(new FakeEngine());
    const parentId = newAssistantSession(manager);
    await manager.send(parentId, "hi");
    const fork = manager.fork(parentId, manager.get(parentId).turns[0]?.lastMessageId ?? "");
    expect(() => manager.setEngine(fork.id, "claude-code")).toThrow("A fork keeps");
  });
});

/** A namer that a test answers by hand, so it controls when the name arrives. */
function handNamer(everyTurns = 3): ChatNaming & {
  readonly asked: BranchNameRequest[];
  answer(name: string | null): Promise<void>;
} {
  const asked: BranchNameRequest[] = [];
  const waiting: ((name: string | null) => void)[] = [];
  return {
    asked,
    namesAfter: (turnCount) => turnCount === 1 || turnCount % everyTurns === 0,
    name: (request) => {
      asked.push(request);
      return new Promise((resolve) => waiting.push(resolve));
    },
    async answer(name) {
      waiting.shift()?.(name);
      // The manager applies the name after the promise settles.
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

describe("chat names (issues 50 and 1288)", () => {
  test("the first message names the chat at once, before Eva answers", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    const done = manager.send(sessionId, "Plan a trip   to Rome\nwith the kids");
    expect(manager.get(sessionId).title).toBe("Plan a trip to Rome");
    expect(events).toMatchObject([{ kind: "session_renamed", title: "Plan a trip to Rome", automatic: true }]);
    await done;
    expect(manager.get(sessionId).title).toBe("Plan a trip to Rome");
    expect(manager.get(sessionId).titleByHand).toBe(false);
  });

  test("the first turn asks for a name, and the name replaces the first-line title", async () => {
    const namer = handNamer();
    const manager = createManager(new FakeEngine(), { chatNaming: namer });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Plan a trip to Rome\nwith the kids");
    // The turn never waits for the name.
    expect(manager.get(sessionId).title).toBe("Plan a trip to Rome");
    expect(namer.asked).toMatchObject([
      {
        engine: "claude-code",
        model: "opus",
        currentName: "Plan a trip to Rome",
        earlierNames: [],
        turns: [{ userText: "Plan a trip to Rome\nwith the kids", answerText: "answer 1" }],
      },
    ]);
    await namer.answer("🇮🇹 Rome trip");
    expect(manager.get(sessionId).title).toBe("🇮🇹 Rome trip");
    expect(manager.get(sessionId).autoNames).toEqual(["🇮🇹 Rome trip"]);
    expect(events.filter((event) => event.kind === "session_renamed").at(-1)).toMatchObject({
      title: "🇮🇹 Rome trip",
      automatic: true,
    });
  });

  test("Eva asks again every N turns, with the earlier names, and the same name changes nothing", async () => {
    const namer = handNamer(3);
    const manager = createManager(new FakeEngine(), { chatNaming: namer });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Plan a trip to Rome");
    await namer.answer("Rome trip");
    await manager.send(sessionId, "Hotels");
    expect(namer.asked).toHaveLength(1);
    await manager.send(sessionId, "Museums");
    expect(namer.asked).toHaveLength(2);
    expect(namer.asked[1]).toMatchObject({ currentName: "Rome trip", earlierNames: ["Rome trip"] });
    expect(namer.asked[1]?.turns).toHaveLength(3);
    const before = events.length;
    await namer.answer("Rome trip");
    expect(events.slice(before).filter((event) => event.kind === "session_renamed")).toEqual([]);
    expect(manager.get(sessionId).autoNames).toEqual(["Rome trip"]);
  });

  test("a rename by hand locks the automatic names, also one that the model is thinking of", async () => {
    const namer = handNamer(2);
    const manager = createManager(new FakeEngine(), { chatNaming: namer });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Plan a trip to Rome");
    manager.rename(sessionId, "Holidays");
    expect(manager.get(sessionId).titleByHand).toBe(true);
    await namer.answer("Rome trip");
    expect(manager.get(sessionId).title).toBe("Holidays");
    await manager.send(sessionId, "Hotels");
    expect(namer.asked).toHaveLength(1);
  });

  test("an automatic name that the person asked for removes the lock, and tells the front ends even when it is the same", async () => {
    const namer = handNamer(2);
    const manager = createManager(new FakeEngine(), { chatNaming: namer });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Plan a trip to Rome");
    await namer.answer(null);
    manager.rename(sessionId, "Holidays");
    events.length = 0;
    expect(manager.renameAutomatically(sessionId, "Holidays").titleByHand).toBe(false);
    // The person asked for it, so a topic that the person named follows it too.
    expect(events).toMatchObject([{ kind: "session_renamed", title: "Holidays" }]);
    expect(events[0]).not.toHaveProperty("automatic");
    await manager.send(sessionId, "Hotels");
    expect(namer.asked).toHaveLength(2);
  });

  test("a fork gets its own fork name at the same turn numbers, and keeps a name given by hand", async () => {
    const namer = handNamer(2);
    const manager = createManager(new FakeEngine(), { chatNaming: namer });
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "Plan a trip to Rome");
    await namer.answer("Rome trip");
    const fork = manager.fork(rootId, manager.get(rootId).turns[0]?.lastMessageId ?? "");
    expect(fork).toMatchObject({ forkName: null, forkNameByHand: false, autoNames: [] });
    await manager.send(fork.id, "By train");
    expect(namer.asked[1]).toMatchObject({ currentName: null, earlierNames: [] });
    expect(namer.asked[1]?.turns).toHaveLength(2);
    await namer.answer("Rome by train");
    expect(manager.get(fork.id).forkName).toBe("Rome by train");
    expect(manager.get(rootId).title).toBe("Rome trip");
    manager.nameFork(fork.id, "Train");
    expect(manager.get(fork.id).forkNameByHand).toBe(true);
    await manager.send(fork.id, "Tickets");
    await manager.send(fork.id, "Seats");
    expect(namer.asked).toHaveLength(2);
    manager.nameForkAutomatically(fork.id, "Train trip");
    expect(manager.get(fork.id).forkNameByHand).toBe(false);
  });

  test("a failed turn does not count, so the first answer still asks for a name", async () => {
    const namer = handNamer(10);
    const engine = new FakeEngine((request, turnNumber) =>
      turnNumber === 1 ? [{ kind: "turn_failed", reason: "boom" }] : FakeEngine.answer(request, "ok"),
    );
    const manager = createManager(engine, { chatNaming: namer });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Plan a trip to Rome");
    expect(namer.asked).toEqual([]);
    await manager.send(sessionId, "Again");
    expect(namer.asked).toHaveLength(1);
  });

  test("a fork that becomes the chat while the model thinks takes the name as its title", async () => {
    const namer = handNamer(2);
    const manager = createManager(new FakeEngine(), { chatNaming: namer });
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "Plan a trip to Rome");
    await namer.answer("Rome trip");
    const fork = manager.fork(rootId, manager.get(rootId).turns[0]?.lastMessageId ?? "");
    await manager.send(fork.id, "By train");
    expect(manager.deleteBranch(rootId).heirId).toBe(fork.id);
    await namer.answer("Rome by train");
    expect(manager.get(fork.id)).toMatchObject({ parentId: null, title: "Rome by train", forkName: null });
  });

  test("a fork name of the first branch stays out of the earlier names of its title", async () => {
    const namer = handNamer(2);
    const manager = createManager(new FakeEngine(), { chatNaming: namer });
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "Plan a trip to Rome");
    await namer.answer("Rome trip");
    manager.nameForkAutomatically(rootId, "By plane");
    expect(manager.get(rootId).autoNames).toEqual(["Rome trip"]);
  });

  test("with the names off, the first line still names the chat, and no model call runs", async () => {
    const namer = { ...handNamer(), namesAfter: () => false };
    const manager = createManager(new FakeEngine(), { chatNaming: namer });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Plan a trip to Rome");
    expect(manager.get(sessionId).title).toBe("Plan a trip to Rome");
    expect(namer.asked).toEqual([]);
  });

  test("a schedule's title and a continued chat's title are locked from the start", async () => {
    const namer = handNamer();
    const manager = createManager(new FakeEngine(), { chatNaming: namer });
    const scheduled = manager.createSession({
      mode: "assistant",
      engine: "claude-code",
      model: "opus",
      startFolder: "/vault",
      source: "schedule",
      title: "Morning",
    }).id;
    await manager.send(scheduled, "Good morning");
    expect(manager.get(scheduled).title).toBe("Morning");
    expect(namer.asked).toHaveLength(0);
    const old = newAssistantSession(manager);
    const continued = manager.continueFrom(newAssistantSession(manager), old, null);
    expect(continued.titleByHand).toBe(true);
    await manager.send(continued.id, "Go on");
    expect(manager.get(continued.id).title).toBe("New chat (continued)");
  });

  test("a namer that fails, or a name that cleans to nothing, keeps the title and leaks no rejection", async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", record);
    try {
      const failing = createManager(new FakeEngine(), {
        chatNaming: { namesAfter: () => true, name: () => Promise.reject(new Error("boom")) },
      });
      const first = newAssistantSession(failing);
      await failing.send(first, "Hello there");
      const blank = createManager(new FakeEngine(), {
        chatNaming: { namesAfter: () => true, name: () => Promise.resolve(" \n ") },
      });
      const second = newAssistantSession(blank);
      await blank.send(second, "Good morning");
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(failing.get(first).title).toBe("Hello there");
      expect(blank.get(second).title).toBe("Good morning");
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", record);
    }
  });

  test("a chat deleted before its name arrives stays deleted", async () => {
    const namer = handNamer();
    const manager = createManager(new FakeEngine(), { chatNaming: namer });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "Hello there");
    manager.delete(sessionId);
    await namer.answer("Greeting");
    expect(manager.list()).toEqual([]);
  });
});

describe("renames (issue 46)", () => {
  test("a rename saves the title, tells every front end, and survives a restart", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    expect(manager.rename(sessionId, "  Trip plans  ").title).toBe("Trip plans");
    expect(events).toMatchObject([{ kind: "session_renamed", sessionId, title: "Trip plans" }]);
    expect(createManager(new FakeEngine()).get(sessionId).title).toBe("Trip plans");
  });

  test("a renamed chat keeps its title after its first message", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    manager.rename(sessionId, "Trip plans");
    await manager.send(sessionId, "Hello there, Eva", "api");
    expect(manager.get(sessionId).title).toBe("Trip plans");
  });

  test("a rename during a turn stays when the turn ends", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    const done = manager.send(sessionId, "Hello there, Eva");
    manager.rename(sessionId, "Trip plans");
    await done;
    expect(manager.get(sessionId).title).toBe("Trip plans");
  });

  test("a fork name is the fork's own: it tells every front end, survives a restart, and leaves the title (issue 637)", async () => {
    const manager = createManager(new FakeEngine());
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "Hello there, Eva");
    const fork = manager.fork(rootId, manager.get(rootId).turns[0]?.lastMessageId ?? "");
    expect(fork.forkName).toBeNull();
    events.length = 0;
    expect(manager.nameFork(fork.id, "  Short\nanswer  ").forkName).toBe("Short answer");
    expect(events).toMatchObject([{ kind: "fork_named", sessionId: fork.id, name: "Short answer" }]);
    const restarted = createManager(new FakeEngine());
    expect(restarted.get(fork.id).forkName).toBe("Short answer");
    expect(restarted.get(fork.id).title).toBe(manager.get(rootId).title);
    // A rename of the chat leaves the fork name.
    restarted.rename(rootId, "Trip plans");
    expect(restarted.get(fork.id).forkName).toBe("Short answer");
  });

  test("a pinned page is a fact of one branch: it tells every front end, survives a restart, and a fork has none (#1130)", async () => {
    const manager = createManager(new FakeEngine());
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "Hello there, Eva");
    events.length = 0;
    expect(manager.pinPage(rootId, ".eva/pages/chart.html").pinnedPage).toBe(".eva/pages/chart.html");
    expect(events).toMatchObject([{ kind: "page_pinned", sessionId: rootId, path: ".eva/pages/chart.html" }]);
    expect(createManager(new FakeEngine()).get(rootId).pinnedPage).toBe(".eva/pages/chart.html");
    const fork = manager.fork(rootId, manager.get(rootId).turns[0]?.lastMessageId ?? "");
    expect(fork.pinnedPage).toBeNull();
    // A pin of another page replaces the first, and Unpin keeps nothing.
    expect(manager.pinPage(rootId, ".eva/pages/steps.html").pinnedPage).toBe(".eva/pages/steps.html");
    events.length = 0;
    expect(manager.pinPage(rootId, null).pinnedPage).toBeNull();
    expect(events).toMatchObject([{ kind: "page_pinned", sessionId: rootId, path: null }]);
    // The same pin again tells nobody.
    events.length = 0;
    manager.pinPage(rootId, null);
    expect(events).toEqual([]);
  });

  test("only a chat with Eva pins a page, and any chat can drop a pin (#1130)", () => {
    const manager = createManager(new FakeEngine());
    const project = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: "/vault/Projects/p/repos/clone-0",
      source: "web",
      projectId: "p",
      clone: "clone-0",
    });
    expect(() => manager.pinPage(project.id, ".eva/pages/chart.html")).toThrow(
      expect.objectContaining({ code: "page_not_pinnable" }),
    );
    expect(() => assertPinnable(project)).toThrow(expect.objectContaining({ code: "page_not_pinnable" }));
    expect(manager.pinPage(project.id, null).pinnedPage).toBeNull();
    expect(() => assertPinnable(manager.get(newAssistantSession(manager)))).not.toThrow();
  });

  test("a removed page leaves the pin of every chat that pins it (#1130)", () => {
    const manager = createManager(new FakeEngine());
    const first = newAssistantSession(manager);
    const second = newAssistantSession(manager);
    const third = newAssistantSession(manager);
    manager.pinPage(first, ".eva/pages/chart.html");
    manager.pinPage(second, ".eva/pages/chart.html");
    manager.pinPage(third, ".eva/pages/steps.html");
    events.length = 0;
    manager.unpinEverywhere(".eva/pages/chart.html");
    expect(manager.get(first).pinnedPage).toBeNull();
    expect(manager.get(second).pinnedPage).toBeNull();
    expect(manager.get(third).pinnedPage).toBe(".eva/pages/steps.html");
    expect(events.map((event) => event.kind)).toEqual(["page_pinned", "page_pinned"]);
  });

  test("a page that moved keeps the pin of every chat that pins it (#1379)", () => {
    const manager = createManager(new FakeEngine());
    const first = newAssistantSession(manager);
    const second = newAssistantSession(manager);
    manager.pinPage(first, ".eva/pages/chart.html");
    manager.pinPage(second, ".eva/pages/steps.html");
    events.length = 0;
    manager.repinEverywhere(".eva/pages/chart.html", "Notes/chart.html");
    expect(manager.get(first).pinnedPage).toBe("Notes/chart.html");
    expect(manager.get(second).pinnedPage).toBe(".eva/pages/steps.html");
    expect(events.map((event) => event.kind)).toEqual(["page_pinned"]);
  });

  test("a fork name is redacted, and the first branch takes one too (issues 637, 647)", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-telegram-token-value");
    const manager = createManager(new FakeEngine(), { redactor });
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "Hello there, Eva");
    const fork = manager.fork(rootId, manager.get(rootId).turns[0]?.lastMessageId ?? "");
    expect(manager.nameFork(fork.id, "key the-telegram-token-value").forkName).toBe("key [redacted]");
    expect(() => manager.nameFork(fork.id, "   ")).toThrow(expect.objectContaining({ code: "title_invalid" }));
    expect(manager.nameFork(rootId, "Main").forkName).toBe("Main");
    expect(manager.get(rootId).title).not.toBe("Main");
  });

  test("a title is one line, cut to the title length, and redacted", () => {
    const redactor = new Redactor();
    redactor.addSecret("the-telegram-token-value");
    const manager = createManager(new FakeEngine(), { redactor });
    const sessionId = newAssistantSession(manager);
    expect(manager.rename(sessionId, "first\nsecond").title).toBe("first second");
    expect(manager.rename(sessionId, "x".repeat(80)).title).toBe(`${"x".repeat(59)}…`);
    expect(manager.rename(sessionId, "key the-telegram-token-value").title).toBe("key [redacted]");
  });

  test("a cut never splits an emoji", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    expect(manager.rename(sessionId, `${"x".repeat(58)}🙂🙂🙂`).title).toBe(`${"x".repeat(58)}🙂…`);
  });

  test("the same title again tells the front ends again, so Telegram can retry a refused topic rename", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    manager.rename(sessionId, "Trip plans");
    expect(manager.rename(sessionId, " Trip plans ").title).toBe("Trip plans");
    expect(events.filter((event) => event.kind === "session_renamed")).toHaveLength(2);
  });

  test("an empty title is refused", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    let caught: unknown;
    try {
      manager.rename(sessionId, " \n ");
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "title_invalid")).toBe(true);
    expect(manager.get(sessionId).title).toBe("New chat");
    expect(events).toEqual([]);
  });
});

describe("a chat that continues another chat from a summary (#522)", () => {
  test("it links the old chat, keeps a redacted draft, takes a title from the old chat, and survives a restart", () => {
    const redactor = new Redactor();
    redactor.addSecret("the-telegram-token-value");
    const manager = createManager(new FakeEngine(), { redactor });
    const oldId = newAssistantSession(manager);
    manager.rename(oldId, "Trip plans");
    const newId = newAssistantSession(manager);
    const linked = manager.continueFrom(newId, oldId, "Goal: book a flight. Key the-telegram-token-value");
    expect(linked).toMatchObject({
      continuedFrom: oldId,
      firstMessageDraft: "Goal: book a flight. Key [redacted]",
      title: "Trip plans (continued)",
    });
    expect(createManager(new FakeEngine()).get(newId)).toMatchObject({ continuedFrom: oldId });
  });

  test("an empty summary gives no draft, and a long title is cut", () => {
    const manager = createManager(new FakeEngine());
    const oldId = newAssistantSession(manager);
    manager.rename(oldId, "x".repeat(60));
    const newId = newAssistantSession(manager);
    const linked = manager.continueFrom(newId, oldId, null);
    expect(linked.firstMessageDraft).toBeNull();
    expect(linked.title).toBe(`${"x".repeat(59)}…`);
  });

  test("the turns of a fork start with its parent's turns up to the fork point", async () => {
    const manager = createManager(new FakeEngine());
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "one");
    await manager.send(rootId, "two");
    const fork = manager.fork(rootId, manager.get(rootId).turns[0]?.lastMessageId ?? "");
    await manager.send(fork.id, "other two");
    expect(manager.branchTurns(fork.id).map((turn) => turn.userText)).toEqual(["one", "other two"]);
    expect(manager.branchTurns(rootId).map((turn) => turn.userText)).toEqual(["one", "two"]);
    // A retry of the first turn starts with none of its parent's turns.
    const retried = await manager.retry(rootId, 0);
    await waitUntil(() => manager.get(retried.id).turns.length === 1 && !manager.isBusy(retried.id));
    expect(manager.branchTurns(retried.id).map((turn) => turn.userText)).toEqual(["one"]);
  });

  test("a chat with turns cannot continue another chat", async () => {
    const manager = createManager(new FakeEngine());
    const oldId = newAssistantSession(manager);
    const newId = newAssistantSession(manager);
    await manager.send(newId, "Hello");
    let caught: unknown;
    try {
      manager.continueFrom(newId, oldId, "summary");
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "session_busy")).toBe(true);
  });
});

describe("the model of a chat (#1260)", () => {
  test("a new model or effort tells every front end, and a choice that changes nothing tells none", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    const { modelAlias, effort } = manager.get(sessionId);
    manager.setModel(sessionId, modelAlias);
    manager.setEffort(sessionId, effort);
    expect(events).toEqual([]);
    manager.setModel(sessionId, "haiku");
    manager.setEffort(sessionId, "high");
    expect(events).toMatchObject([
      { kind: "session_model_changed", sessionId },
      { kind: "session_model_changed", sessionId },
    ]);
  });
});

describe("archived chats (issue 388)", () => {
  test("an archive saves the flag, tells every front end, and survives a restart", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    expect(manager.get(sessionId).archived).toBe(false);
    expect(manager.setArchived(sessionId, true).archived).toBe(true);
    expect(events).toMatchObject([{ kind: "session_archived", sessionId, archived: true }]);
    expect(createManager(new FakeEngine()).get(sessionId).archived).toBe(true);
    expect(manager.setArchived(sessionId, false).archived).toBe(false);
  });

  test("a flag that changes nothing tells no front end", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    manager.setArchived(sessionId, false);
    expect(events).toEqual([]);
  });

  test("a new message brings an archived chat back", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    manager.setArchived(sessionId, true);
    await manager.send(sessionId, "Hello again");
    expect(manager.get(sessionId).archived).toBe(false);
    expect(events.filter((event) => event.kind === "session_archived")).toMatchObject([
      { archived: true },
      { archived: false },
    ]);
  });

  test("a new message in a fork brings its archived chat back", async () => {
    const manager = createManager(new FakeEngine());
    const parentId = newAssistantSession(manager);
    await manager.send(parentId, "one");
    const fork = manager.fork(parentId, manager.get(parentId).turns[0]?.lastMessageId ?? "");
    manager.setArchived(parentId, true);
    await manager.send(fork.id, "another path");
    expect(manager.get(parentId).archived).toBe(false);
  });

  test("an archive of an unknown chat is refused", () => {
    const manager = createManager(new FakeEngine());
    let caught: unknown;
    try {
      manager.setArchived("missing", true);
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "session_not_found")).toBe(true);
  });
});

describe("closed chats (issue 521)", () => {
  function caughtFrom(action: () => unknown): unknown {
    try {
      return action();
    } catch (error) {
      return error;
    }
  }

  test("a close covers the chat and every fork, tells the front ends, and survives a restart", async () => {
    const manager = createManager(new FakeEngine());
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "one");
    const fork = manager.fork(rootId, manager.get(rootId).turns[0]?.lastMessageId ?? "");
    const other = newAssistantSession(manager);
    events = [];
    expect(manager.get(rootId).closed).toBe(false);
    expect(manager.close(rootId).sort()).toEqual([rootId, fork.id].sort());
    expect(manager.get(rootId).closed).toBe(true);
    expect(manager.get(fork.id).closed).toBe(true);
    expect(manager.get(other).closed).toBe(false);
    expect(events.map((event) => [event.kind, event.sessionId])).toEqual([
      ["session_closed", rootId],
      ["session_closed", fork.id],
    ]);
    expect(createManager(new FakeEngine()).get(fork.id).closed).toBe(true);
  });

  test("a closed chat keeps its history, and refuses a message, a fork, a retry and a model", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    manager.close(sessionId);
    expect(manager.get(sessionId).turns).toHaveLength(1);
    expect(
      isEvaError(
        caughtFrom(() => manager.send(sessionId, "two")),
        "session_closed",
      ),
    ).toBe(true);
    const messageId = manager.get(sessionId).turns[0]?.lastMessageId ?? "";
    expect(
      isEvaError(
        caughtFrom(() => manager.fork(sessionId, messageId)),
        "session_closed",
      ),
    ).toBe(true);
    expect(isEvaError(await manager.retry(sessionId, 0).catch((error: unknown) => error), "session_closed")).toBe(true);
    // A closed chat takes no next turn, so a new model would never answer (#545).
    expect(
      isEvaError(
        caughtFrom(() => manager.setModel(sessionId, "haiku")),
        "session_closed",
      ),
    ).toBe(true);
    expect(manager.get(sessionId).modelAlias).toBe("opus");
    expect(engine.requests).toHaveLength(1);
    expect(manager.list()).toHaveLength(1);
  });

  test("a chat where Eva works now is not closed", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    const sent = manager.send(sessionId, "one");
    expect(
      isEvaError(
        caughtFrom(() => manager.close(sessionId)),
        "session_busy",
      ),
    ).toBe(true);
    await sent;
    expect(manager.get(sessionId).closed).toBe(false);
  });

  test("a record from before the field reads as open", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    const path = join(folder, "sessions.json");
    const stored = JSON.parse(readFileSync(path, "utf8")) as { sessions: Record<string, unknown>[] };
    for (const session of stored.sessions) Reflect.deleteProperty(session, "closed");
    writeFileSync(path, JSON.stringify(stored));
    expect(createManager(new FakeEngine()).get(sessionId).closed).toBe(false);
  });
});

describe("seen turns (issue 381)", () => {
  test("a new chat has no unseen turn, and an answer is unseen until the person sees it", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    expect(manager.get(sessionId).seenTurns).toBe(0);
    await manager.send(sessionId, "Hello there, Eva", "api");
    expect(manager.get(sessionId)).toMatchObject({ seenTurns: 0, turns: [{}] });
    expect(manager.markSeen(sessionId, 1).seenTurns).toBe(1);
    expect(events.filter((event) => event.kind === "session_seen")).toMatchObject([
      { kind: "session_seen", sessionId, seenTurns: 1 },
    ]);
    expect(createManager(new FakeEngine()).get(sessionId).seenTurns).toBe(1);
  });

  test("the count never goes back, and never past the stored turns", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    await manager.send(sessionId, "two");
    manager.markSeen(sessionId, 2);
    // A page that loaded before the second answer sends an old count.
    expect(manager.markSeen(sessionId, 1).seenTurns).toBe(2);
    // A count from the future cannot hide a turn that ends later.
    expect(manager.markSeen(sessionId, 9).seenTurns).toBe(2);
  });

  test("a count that changes nothing tells no front end", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    events = [];
    manager.markSeen(sessionId, 0);
    manager.markSeen(sessionId, 1);
    manager.markSeen(sessionId, 1);
    expect(events.filter((event) => event.kind === "session_seen")).toHaveLength(1);
  });

  test("a chat marked as unread has its last answer unseen again, on every front end (#1101)", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    await manager.send(sessionId, "two");
    manager.markSeen(sessionId, 2);
    events = [];
    expect(manager.markUnread(sessionId).seenTurns).toBe(1);
    expect(events.filter((event) => event.kind === "session_seen")).toMatchObject([
      { kind: "session_seen", sessionId, seenTurns: 1 },
    ]);
    expect(createManager(new FakeEngine()).get(sessionId).seenTurns).toBe(1);
    // It is unread already: nothing changes, and no front end hears of it.
    expect(manager.markUnread(sessionId).seenTurns).toBe(1);
    expect(events.filter((event) => event.kind === "session_seen")).toHaveLength(1);
  });

  test("a chat with no turn has nothing to mark as unread", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    events = [];
    expect(manager.markUnread(sessionId).seenTurns).toBe(0);
    expect(events.filter((event) => event.kind === "session_seen")).toHaveLength(0);
  });

  test("an answer to a Telegram message is seen, because Telegram showed it", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "from the phone", "telegram");
    expect(manager.get(sessionId).seenTurns).toBe(1);
    await manager.send(sessionId, "from the web app", "api");
    expect(manager.get(sessionId).seenTurns).toBe(1);
  });

  test("a turn records whether Eva sent its message, so a front end does not show it as the person's", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "from the web app", "api");
    await manager.send(sessionId, "[Project work finished: example-app]");
    // A person's message in the same turn makes the turn the person's.
    await Promise.all([manager.send(sessionId, "a result"), manager.send(sessionId, "and a question", "telegram")]);
    expect(manager.get(sessionId).turns.map((turn) => turn.fromEva)).toEqual([false, true, false]);
  });

  test("a project work result keeps its facts in the turn, redacted, so a front end shows a card for it", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value-123");
    const manager = createManager(new FakeEngine(), { redactor });
    const sessionId = newAssistantSession(manager);
    const report = {
      projectId: "2025-03-02-1015-example-app",
      projectTitle: "Example app",
      projectSessionId: "p1",
      request: "Fix the login bug.",
      clone: "clone-0",
      repositories: [{ name: "example-app", branch: "fix-the-secret-value-123", pullRequest: 12 }],
      failed: false,
      result: "Fixed it. The key is the-secret-value-123.",
      resultCut: false,
    };
    await manager.send(sessionId, "[Project work finished: example-app]", "eva", { projectReport: report });
    await manager.send(sessionId, "Thanks", "api");
    const turns = manager.get(sessionId).turns;
    expect(turns[0]?.projectReports).toEqual([
      {
        ...report,
        repositories: [{ name: "example-app", branch: "fix-[redacted]", pullRequest: 12 }],
        result: "Fixed it. The key is [redacted].",
      },
    ]);
    expect(turns[1]?.projectReports).toEqual([]);
  });

  test("a turn with a result and a person's message keeps the person's words apart, so the result shows once", async () => {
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
    expect(manager.get(sessionId).turns[0]).toMatchObject({
      userText: "[Project work finished: example-app]\n\nand a question",
      fromEva: false,
      personText: "and a question",
      projectReports: [report],
    });
    // A turn that only the person sent needs no second copy of the text.
    await manager.send(sessionId, "thanks", "api");
    expect(manager.get(sessionId).turns[1]?.personText).toBeNull();
  });

  test("a failed turn and a follow-up of the mode record who sent the message too", async () => {
    followUps = ["continue the skill run", null];
    const manager = createManager(
      new FakeEngine((request, turnNumber) =>
        turnNumber === 1 ? FakeEngine.answer(request, "ok") : [{ kind: "turn_failed", reason: "boom" }],
      ),
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "start the skill", "api");
    expect(manager.get(sessionId).turns).toMatchObject([
      { fromEva: false, failure: null },
      { fromEva: true, failure: "boom" },
    ]);
  });

  test("a missing chat is refused", () => {
    const manager = createManager(new FakeEngine());
    let caught: unknown;
    try {
      manager.markSeen("missing", 1);
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "session_not_found")).toBe(true);
  });
});

describe("event order", () => {
  test("a turn is in the session list before its turn_finished event goes out", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    const turnsSeen: number[] = [];
    manager.subscribe((event) => {
      if (event.kind === "turn_finished") turnsSeen.push(manager.get(sessionId).turns.length);
    });
    await manager.send(sessionId, "hi");
    expect(turnsSeen).toEqual([1]);
  });
});

describe("exactly one end event (lesson 47)", () => {
  test("a failed turn keeps its activity too", async () => {
    const manager = createManager(
      new FakeEngine(() => [
        { kind: "tool_started", toolUseId: "t1", name: "Bash", category: "command", summary: "ls" },
        { kind: "task_changed", taskId: "k1", description: "look", state: "running" },
        { kind: "turn_failed", reason: "boom" },
      ]),
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "go");
    expect(manager.get(sessionId).turns[0]).toMatchObject({
      toolCount: 1,
      commandCount: 1,
      taskCount: 1,
      steps: [
        { kind: "command", text: "ls" },
        { kind: "task", text: "look" },
      ],
      contextTokens: null,
      contextWindow: null,
    });
    expect(manager.get(sessionId).turns[0]?.failure).not.toBeNull();
  });

  test("a stream that stops without an end gets one turn_failed", async () => {
    const manager = createManager(new FakeEngine(() => [{ kind: "text", text: "half", messageId: "m1" }]));
    await manager.send(newAssistantSession(manager), "go");
    expect(events.filter((event) => event.kind === "turn_failed" || event.kind === "turn_finished")).toHaveLength(1);
    expect(events.at(-1)?.kind).toBe("turn_failed");
  });

  test("an engine that throws gets one turn_failed, and the session is free again", async () => {
    const crashing: AsyncIterable<never> = {
      [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error("engine crashed")) }),
    };
    const manager = createManager(new FakeEngine(() => crashing));
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "go");
    expect(events.map((event) => event.kind)).toEqual([
      "session_renamed",
      "message_received",
      "turn_started",
      "turn_failed",
    ]);
    expect(manager.isBusy(sessionId)).toBe(false);
  });

  test("events after the first end are dropped", async () => {
    const manager = createManager(
      new FakeEngine((request) => [
        ...FakeEngine.answer(request, "a"),
        { kind: "turn_failed", reason: "late" },
        { kind: "text", text: "late", messageId: "x" },
      ]),
    );
    await manager.send(newAssistantSession(manager), "go");
    expect(events.map((event) => event.kind)).toEqual([
      "session_renamed",
      "message_received",
      "turn_started",
      "text",
      "turn_finished",
    ]);
  });
});

describe("forks and retries", () => {
  test("a fork is a new session that branches at one message", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const parentId = newAssistantSession(manager);
    await manager.send(parentId, "one");
    const parent = manager.get(parentId);
    const atMessageId = parent.turns[0]!.lastMessageId!;

    const fork = manager.fork(parentId, atMessageId);
    expect(fork).toMatchObject({ parentId, forkAtMessageId: atMessageId, mode: "assistant", turns: [] });
    await manager.send(fork.id, "another path");
    expect(engine.requests[1]?.history).toEqual({
      kind: "fork",
      fromEngineSessionId: parent.engineSessionId,
      atMessageId,
    });
    expect(manager.get(fork.id).engineSessionId).toBe(`fork-of-${parent.engineSessionId}`);
    await manager.send(fork.id, "and on");
    expect(engine.requests[2]?.history).toEqual({
      kind: "continue",
      engineSessionId: `fork-of-${parent.engineSessionId}`,
    });
  });

  test("a retry of a later turn branches at the answer before it and sends the same text", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    await manager.send(sessionId, "two");
    const original = manager.get(sessionId);

    const retry = await manager.retry(sessionId, 1);
    await waitUntil(() => !manager.isActive(retry.id));
    expect(engine.requests[2]?.prompt).toBe("two");
    expect(engine.requests[2]?.history).toEqual({
      kind: "fork",
      fromEngineSessionId: original.engineSessionId,
      atMessageId: original.turns[0]!.lastMessageId!,
    });
    expect(manager.get(retry.id).parentId).toBe(sessionId);
    expect(manager.get(sessionId).turns).toHaveLength(2);
  });

  test("a retry of the first turn starts a fresh session with the same text", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    const retry = await manager.retry(sessionId, 0);
    await waitUntil(() => !manager.isActive(retry.id));
    expect(engine.requests[1]?.history.kind).toBe("new");
    expect(engine.requests[1]?.prompt).toBe("one");
    expect(manager.get(retry.id).parentId).toBe(sessionId);
  });

  test("a retry keeps who sent the message: the person's stays theirs, and Eva's result keeps its card", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "fix the tests", "api");
    const personRetry = await manager.retry(sessionId, 0);
    await waitUntil(() => !manager.isActive(personRetry.id));
    expect(manager.get(personRetry.id).turns[0]).toMatchObject({ userText: "fix the tests", fromEva: false });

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
    await manager.send(sessionId, "[Project work finished: example-app]", "eva", { projectReport: report });
    const evaRetry = await manager.retry(sessionId, 1);
    await waitUntil(() => !manager.isActive(evaRetry.id));
    expect(manager.get(evaRetry.id).turns.at(-1)).toMatchObject({ fromEva: true, projectReports: [report] });
  });

  test("a retry of a turn that gathered two results and the person's words keeps all of them apart", async () => {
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
    const second = { ...report, projectSessionId: "p2" };
    await Promise.all([
      manager.send(sessionId, "[Project work finished: one]", "eva", { projectReport: report }),
      manager.send(sessionId, "[Project work finished: two]", "eva", { projectReport: second }),
      manager.send(sessionId, "and the tests?", "api"),
    ]);
    const retry = await manager.retry(sessionId, 0);
    await waitUntil(() => !manager.isActive(retry.id));
    expect(manager.get(retry.id).turns[0]).toMatchObject({
      fromEva: false,
      projectReports: [report, second],
      personText: "and the tests?",
    });
  });

  test("a retry answers with its branch at once, before the turn ends", async () => {
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const engine = new FakeEngine(async function* (request, turnNumber) {
      if (turnNumber === 2) await released;
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    const retry = await manager.retry(sessionId, 0);
    expect(manager.isActive(retry.id)).toBe(true);
    expect(retry.turns).toEqual([]);
    release();
    await waitUntil(() => !manager.isActive(retry.id));
    expect(manager.get(retry.id).turns).toHaveLength(1);
  });

  test("a retry after a failed turn branches at the newest answer before it, so the history stays", async () => {
    const engine = new FakeEngine((request, turnNumber) =>
      turnNumber === 2 ? [{ kind: "turn_failed", reason: "offline" }] : FakeEngine.answer(request, "ok"),
    );
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    await manager.send(sessionId, "two");
    await manager.send(sessionId, "three");
    const original = manager.get(sessionId);
    expect(original.turns[1]?.lastMessageId).toBeNull();

    const retry = await manager.retry(sessionId, 2);
    await waitUntil(() => !manager.isActive(retry.id));
    expect(engine.requests[3]?.prompt).toBe("three");
    expect(engine.requests[3]?.history).toEqual({
      kind: "fork",
      fromEngineSessionId: original.engineSessionId,
      atMessageId: original.turns[0]!.lastMessageId!,
    });
  });

  test("a retry of a fork's first turn branches where the fork did, so the parent's history stays", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const parentId = newAssistantSession(manager);
    await manager.send(parentId, "one");
    const parent = manager.get(parentId);
    const atMessageId = parent.turns[0]!.lastMessageId!;
    const fork = manager.fork(parentId, atMessageId);
    await manager.send(fork.id, "another path");

    const retry = await manager.retry(fork.id, 0);
    await waitUntil(() => !manager.isActive(retry.id));
    expect(engine.requests[2]?.prompt).toBe("another path");
    expect(engine.requests[2]?.history).toEqual({
      kind: "fork",
      fromEngineSessionId: parent.engineSessionId,
      atMessageId,
    });
    expect(manager.get(retry.id)).toMatchObject({ parentId, forkAtMessageId: atMessageId });
  });

  test("a retry of the first turn of a fork of a fork branches the middle fork where the last one did", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "one");
    const middle = manager.fork(rootId, manager.get(rootId).turns[0]!.lastMessageId!);
    await manager.send(middle.id, "two");
    const middleRecord = manager.get(middle.id);
    const atMessageId = middleRecord.turns[0]!.lastMessageId!;
    const last = manager.fork(middle.id, atMessageId);
    await manager.send(last.id, "three");

    const retry = await manager.retry(last.id, 0);
    await waitUntil(() => !manager.isActive(retry.id));
    expect(engine.requests[3]?.prompt).toBe("three");
    expect(engine.requests[3]?.history).toEqual({
      kind: "fork",
      fromEngineSessionId: middleRecord.engineSessionId,
      atMessageId,
    });
    expect(manager.get(retry.id)).toMatchObject({ parentId: middle.id, forkAtMessageId: atMessageId });
  });

  test("a retry of a fork whose parent is gone starts from nothing, as a root chat does", async () => {
    const engine = new FakeEngine();
    const first = createManager(engine);
    const parentId = newAssistantSession(first);
    await first.send(parentId, "one");
    const fork = first.fork(parentId, first.get(parentId).turns[0]!.lastMessageId!);
    await first.send(fork.id, "another path");
    // Only a damaged file holds a fork without its parent: a delete removes the forks too.
    new SessionStore(join(folder, "sessions.json"), { now: () => new Date("2026-10-14T12:00:00Z") }).delete(parentId);
    const manager = createManager(engine, { firstId: 100 });

    const retry = await manager.retry(fork.id, 0);
    await waitUntil(() => !manager.isActive(retry.id));
    expect(engine.requests[2]?.history.kind).toBe("new");
    expect(manager.get(retry.id).parentId).toBe(fork.id);
  });

  test("a retry of a turn that does not exist is refused", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    const error: unknown = await manager.retry(sessionId, 3).catch((caught: unknown) => caught);
    expect((error as Error).message).toContain("no turn 3");
  });
});

describe("file snapshots of Project chats (issue 523)", () => {
  /** A Project preparer that records each snapshot, restore and engine start in one list. */
  function snapshotPreparer(
    log: string[],
    options: { failSnapshots?: boolean; failRestore?: boolean } = {},
  ): TurnPreparer {
    return {
      ...preparer,
      snapshot: (_session, id) => {
        log.push(`snapshot ${id}`);
        return options.failSnapshots === true ? Promise.reject(new Error("git broke")) : Promise.resolve(true);
      },
      restore: (_session, id) => {
        log.push(`restore ${id}`);
        return options.failRestore === true ? Promise.reject(new Error("git broke")) : Promise.resolve();
      },
    };
  }

  function newProjectSession(manager: SessionManager, folder = "/vault/Projects/p/repos/clone-0"): string {
    return manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: folder,
      source: "web",
      projectId: "p",
      clone: "clone-0",
    }).id;
  }

  function loggingEngine(log: string[]): FakeEngine {
    return new FakeEngine((request, turnNumber) => {
      log.push("engine");
      return FakeEngine.answer(request, `answer ${String(turnNumber)}`);
    });
  }

  test("a Project turn keeps a snapshot before and after the engine runs", async () => {
    const log: string[] = [];
    const manager = createManager(loggingEngine(log), { projectPreparer: snapshotPreparer(log) });
    const sessionId = newProjectSession(manager);
    await manager.send(sessionId, "one");
    const [start, end] = log.filter((line) => line.startsWith("snapshot")).map((line) => line.split(" ")[1]);
    expect(log).toEqual([`snapshot ${start ?? ""}`, "engine", `snapshot ${end ?? ""}`]);
    expect(manager.get(sessionId).turns[0]).toMatchObject({ startSnapshot: start, endSnapshot: end });
  });

  test("a mode's engine message reaches the engine, and the turn keeps the text as sent (#706)", async () => {
    const engine = new FakeEngine();
    const rewriting: TurnPreparer = {
      ...preparer,
      engineMessage: (_session, text) => `${text} [copy]`,
    };
    const manager = createManager(engine, { projectPreparer: rewriting });
    const sessionId = newProjectSession(manager);
    await manager.send(sessionId, "Read @file:Notes/Plan.md");
    expect(engine.requests[0]?.prompt).toBe("Read @file:Notes/Plan.md [copy]");
    // A retry copies again from the vault, so the record keeps the vault path that the person sent.
    expect(manager.get(sessionId).turns[0]?.userText).toBe("Read @file:Notes/Plan.md");
  });

  test("a failed turn keeps its snapshots too, so a retry can undo it", async () => {
    const log: string[] = [];
    const engine = new FakeEngine(() => [{ kind: "turn_failed", reason: "boom" }]);
    const manager = createManager(engine, { projectPreparer: snapshotPreparer(log) });
    const sessionId = newProjectSession(manager);
    await manager.send(sessionId, "one");
    const turn = manager.get(sessionId).turns[0];
    expect(turn?.failure).toBe("boom");
    expect(turn?.startSnapshot).not.toBeNull();
    expect(turn?.endSnapshot).not.toBeNull();
  });

  test("a failed snapshot leaves the turn without one, and the turn goes on", async () => {
    const log: string[] = [];
    const manager = createManager(loggingEngine(log), {
      projectPreparer: snapshotPreparer(log, { failSnapshots: true }),
    });
    const sessionId = newProjectSession(manager);
    await manager.send(sessionId, "one");
    expect(manager.get(sessionId).turns[0]).toMatchObject({ failure: null, startSnapshot: null, endSnapshot: null });
    expect(logged.some((line) => line.includes("could not keep a snapshot"))).toBe(true);
  });

  test("a repository that Eva refuses shows its reason once in each turn, and the turn goes on (#1131)", async () => {
    const log: string[] = [];
    const reason = "Eva runs no git in app: its git data points to git data in another place.";
    const refusing: TurnPreparer = {
      ...preparer,
      snapshot: () => Promise.reject(new EvaError("repository_refused", reason)),
    };
    const manager = createManager(loggingEngine(log), { projectPreparer: refusing });
    const sessionId = newProjectSession(manager);
    await manager.send(sessionId, "one");
    await manager.send(sessionId, "two");
    expect(log).toEqual(["engine", "engine"]);
    // Once for each turn, not at both snapshots of a turn.
    const notices = events.filter((event) => event.kind === "notice" && event.text === reason);
    expect(notices).toHaveLength(2);
  });

  test("a specialist chat runs with the specialist preparer, and keeps no clone snapshot (#703)", async () => {
    const log: string[] = [];
    const specialistPreparer: TurnPreparer = {
      ...preparer,
      prepare: async (session, context) => {
        log.push("specialist prepare");
        return preparer.prepare(session, context);
      },
    };
    const manager = createManager(loggingEngine(log), {
      projectPreparer: snapshotPreparer(log),
      specialistPreparer,
    });
    const sessionId = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: "/vault/Projects/2025-03-02-1015-coach",
      source: "web",
      projectId: "2025-03-02-1015-coach",
    }).id;
    await manager.send(sessionId, "one");
    expect(log).toEqual(["specialist prepare", "engine"]);
    // A retry with undo takes back the vault files before it starts, so no clone restore waits.
    const retry = await manager.retry(sessionId, 0, "undo");
    expect(retry.pendingRestore).toBeNull();
    await waitUntil(() => !manager.isActive(retry.id));
  });

  test("an Assistant turn keeps no snapshot", async () => {
    const manager = createManager(new FakeEngine(), { projectPreparer: snapshotPreparer([]) });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    expect(manager.get(sessionId).turns[0]).toMatchObject({ startSnapshot: null, endSnapshot: null });
  });

  test("an undo retry brings back the files of the turn before its engine runs", async () => {
    const log: string[] = [];
    const manager = createManager(loggingEngine(log), { projectPreparer: snapshotPreparer(log) });
    const sessionId = newProjectSession(manager);
    await manager.send(sessionId, "one");
    await manager.send(sessionId, "two");
    const before = manager.get(sessionId).turns[1]!.startSnapshot!;
    log.length = 0;

    const retry = await manager.retry(sessionId, 1, "undo");
    expect(retry.pendingRestore).toBe(before);
    await waitUntil(() => !manager.isActive(retry.id));

    // First a snapshot of the files as they are, so a change by hand after the last turn stays.
    expect(log[0]?.startsWith("snapshot ")).toBe(true);
    expect(log[1]).toBe(`restore ${before}`);
    expect(log[2]?.startsWith("snapshot ")).toBe(true);
    expect(log[3]).toBe("engine");
    expect(manager.get(retry.id).pendingRestore).toBeNull();
    expect(manager.get(retry.id).turns[0]?.userText).toBe("two");
  });

  test("a retry that keeps the files brings nothing back", async () => {
    const log: string[] = [];
    const manager = createManager(loggingEngine(log), { projectPreparer: snapshotPreparer(log) });
    const sessionId = newProjectSession(manager);
    await manager.send(sessionId, "one");
    const retry = await manager.retry(sessionId, 0, "keep");
    await waitUntil(() => !manager.isActive(retry.id));
    expect(log.some((line) => line.startsWith("restore"))).toBe(false);
  });

  test("an undo retry of a turn with no snapshot is refused, and makes no branch", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newProjectSession(manager);
    await manager.send(sessionId, "one");
    const error: unknown = await manager.retry(sessionId, 0, "undo").catch((caught: unknown) => caught);
    expect(isEvaError(error, "snapshot_missing")).toBe(true);
    expect(manager.list()).toHaveLength(1);
  });

  test("a failed restore fails the turn and keeps the request for the next message", async () => {
    const log: string[] = [];
    const manager = createManager(loggingEngine(log), {
      projectPreparer: snapshotPreparer(log, { failRestore: true }),
    });
    const sessionId = newProjectSession(manager);
    await manager.send(sessionId, "one");
    log.length = 0;
    const retry = await manager.retry(sessionId, 0, "undo");
    await waitUntil(() => !manager.isActive(retry.id));
    const record = manager.get(retry.id);
    expect(record.turns[0]?.failure).toContain("could not bring back the files");
    expect(record.pendingRestore).not.toBeNull();
    expect(log).not.toContain("engine");
  });

  test("endSnapshotAt gives the snapshot after an answer, and refuses an answer with none", async () => {
    const log: string[] = [];
    const manager = createManager(new FakeEngine(), { projectPreparer: snapshotPreparer(log) });
    const sessionId = newProjectSession(manager);
    await manager.send(sessionId, "one");
    const turn = manager.get(sessionId).turns[0]!;
    expect(manager.endSnapshotAt(sessionId, turn.lastMessageId!)).toBe(turn.endSnapshot!);
    expect(() => manager.endSnapshotAt(sessionId, "no-such-message")).toThrow("no snapshot");
  });
});

describe("chats that move to another clone (issue 523)", () => {
  function newProjectSession(manager: SessionManager): string {
    return manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: "/clones/clone-0",
      source: "web",
      projectId: "p",
      clone: "clone-0",
    }).id;
  }

  test("a moved branch is the root of its clone, names its parent, and goes on from the point", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const parentId = newProjectSession(manager);
    await manager.send(parentId, "one");
    const parent = manager.get(parentId);
    const point = { engineSessionId: parent.engineSessionId, atMessageId: parent.turns[0]!.lastMessageId! };

    const moved = manager.createMovedBranch(parentId, point, { startFolder: "/clones/clone-1", clone: "clone-1" });
    expect(moved).toMatchObject({
      titleByHand: parent.titleByHand,
      autoNames: parent.autoNames,
      forkNameByHand: false,
      parentId: null,
      forkAtMessageId: null,
      startFolder: "/clones/clone-1",
      clone: "clone-1",
      projectId: "p",
      title: parent.title,
      forkedFrom: { sessionId: parentId, clone: "clone-0", ...point },
    });
    // Its first turn goes on from the parent's engine session, so it keeps the engine.
    expect(() => manager.setEngine(moved.id, "claude-code")).toThrow("keeps the engine");
    await manager.send(moved.id, "another way");
    expect(engine.requests[1]?.history).toEqual({
      kind: "fork",
      fromEngineSessionId: point.engineSessionId,
      atMessageId: point.atMessageId,
    });
    expect(engine.requests[1]?.startFolder).toBe("/clones/clone-1");

    // The parent's delete leaves it.
    expect(manager.delete(parentId)).toEqual([parentId]);
    expect(manager.get(moved.id).turns).toHaveLength(1);
  });

  test("a moved branch with no point starts a new history", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const parentId = newProjectSession(manager);
    const moved = manager.createMovedBranch(parentId, null, { startFolder: "/clones/clone-1", clone: "clone-1" });
    // With no history to go on from, it may still choose its engine.
    expect(manager.setEngine(moved.id, "claude-code").forkedFrom?.sessionId).toBe(parentId);
    await manager.send(moved.id, "first");
    expect(engine.requests[0]?.history.kind).toBe("new");
  });

  test("an undo stops when Eva cannot keep the files as they are first", async () => {
    const log: string[] = [];
    let snapshots = 0;
    const projectPreparer: TurnPreparer = {
      ...preparer,
      snapshot: () => {
        snapshots += 1;
        return Promise.resolve(snapshots <= 2);
      },
      restore: (_session, id) => {
        log.push(`restore ${id}`);
        return Promise.resolve();
      },
    };
    const manager = createManager(new FakeEngine(), { projectPreparer });
    const sessionId = newProjectSession(manager);
    await manager.send(sessionId, "one");
    const retry = await manager.retry(sessionId, 0, "undo");
    await waitUntil(() => !manager.isActive(retry.id));
    expect(manager.get(retry.id).turns[0]?.failure).toContain("did not undo");
    expect(log).toEqual([]);
  });

  test("a retry of a moved chat's first turn goes on from the same point", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const parentId = newProjectSession(manager);
    await manager.send(parentId, "one");
    const parent = manager.get(parentId);
    const point = { engineSessionId: parent.engineSessionId, atMessageId: parent.turns[0]!.lastMessageId! };
    const moved = manager.createMovedBranch(parentId, point, { startFolder: "/clones/clone-1", clone: "clone-1" });
    await manager.send(moved.id, "another way");

    expect(manager.retryPoint(moved.id, 0)).toEqual(point);
    const retry = await manager.retry(moved.id, 0);
    await waitUntil(() => !manager.isActive(retry.id));
    expect(manager.get(retry.id)).toMatchObject({
      parentId: moved.id,
      forkAtMessageId: null,
      startFolder: "/clones/clone-1",
    });
    expect(engine.requests[2]?.history).toEqual({
      kind: "fork",
      fromEngineSessionId: point.engineSessionId,
      atMessageId: point.atMessageId,
    });
  });

  test("retryPoint gives the answer before the turn, the fork point, or null", async () => {
    const manager = createManager(new FakeEngine());
    const rootId = newProjectSession(manager);
    await manager.send(rootId, "one");
    await manager.send(rootId, "two");
    const root = manager.get(rootId);
    expect(manager.retryPoint(rootId, 0)).toBeNull();
    expect(manager.retryPoint(rootId, 1)).toEqual({
      engineSessionId: root.engineSessionId,
      atMessageId: root.turns[0]!.lastMessageId!,
    });
    const fork = manager.fork(rootId, root.turns[0]!.lastMessageId!);
    await manager.send(fork.id, "three");
    expect(manager.retryPoint(fork.id, 0)).toEqual({
      engineSessionId: root.engineSessionId,
      atMessageId: root.turns[0]!.lastMessageId!,
    });
  });

  test("carryHistory asks the engine, and an engine without the step needs none", () => {
    const plain = createManager(new FakeEngine());
    const input = { engineSessionId: "e1", toFolder: "/clones/clone-1", environment: {} };
    expect(plain.carryHistory("claude-code", input)).toBe(true);
    expect(plain.carryHistory("pi", input)).toBe(false);

    const answers = [false];
    const carrying = Object.assign(new FakeEngine(), {
      carryHistory: () => {
        const answer = answers.shift();
        if (answer === undefined) throw new Error("disk full");
        return answer;
      },
    });
    const manager = createManager(carrying, { firstId: 100 });
    expect(manager.carryHistory("claude-code", input)).toBe(false);
    expect(manager.carryHistory("claude-code", input)).toBe(false);
  });
});

describe("delete", () => {
  test("a delete removes the chat and its forks, and tells the front ends of each one", async () => {
    const manager = createManager(new FakeEngine());
    const rootId = newAssistantSession(manager);
    const otherId = newAssistantSession(manager);
    await manager.send(rootId, "one");
    const fork = manager.fork(rootId, manager.get(rootId).turns[0]!.lastMessageId!);
    const forkOfFork = manager.fork(fork.id, "message-1");
    events = [];

    expect(manager.delete(rootId).sort()).toEqual([rootId, fork.id, forkOfFork.id].sort());
    expect(manager.list().map((session) => session.id)).toEqual([otherId]);
    expect(events.map((event) => [event.kind, event.sessionId]).sort()).toEqual(
      [rootId, fork.id, forkOfFork.id].map((id) => ["session_deleted", id]).sort(),
    );
  });

  test("a delete of a chat that works, or of one of its forks that works, is refused", async () => {
    const engine = new FakeEngine(async function* (request) {
      await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve()));
      yield { kind: "turn_failed", reason: "The turn was stopped." };
    });
    const manager = createManager(engine);
    const rootId = newAssistantSession(manager);
    const fork = manager.fork(rootId, "message-1");
    const turn = manager.send(fork.id, "long work");

    let refused: unknown = null;
    try {
      manager.delete(rootId);
    } catch (error) {
      refused = error;
    }
    expect(isEvaError(refused, "session_busy")).toBe(true);
    expect(manager.list()).toHaveLength(2);
    for (let attempt = 0; attempt < 200 && !manager.stop(fork.id); attempt += 1) await Bun.sleep(5);
    await turn;
  });

  test("a delete removes the whole tree before any front end hears of it", () => {
    const manager = createManager(new FakeEngine());
    const rootId = newAssistantSession(manager);
    manager.fork(rootId, "message-1");
    const seen: number[] = [];
    manager.subscribe((event) => {
      if (event.kind === "session_deleted") seen.push(manager.list().length);
    });
    manager.delete(rootId);
    expect(seen).toEqual([0, 0]);
  });

  test("a delete of an unknown chat is an EvaError", () => {
    const manager = createManager(new FakeEngine());
    expect(() => manager.delete("nothing")).toThrow("No session nothing.");
  });
});

describe("delete one branch (issue 647)", () => {
  /** A chat with three turns, a fork at the second answer with its own turn, and an empty fork at the third. */
  async function chatWithForks(
    manager: SessionManager,
  ): Promise<{ root: SessionRecord; first: SessionRecord; second: SessionRecord }> {
    const rootId = newAssistantSession(manager);
    for (const text of ["one", "two", "three"]) await manager.send(rootId, text);
    const root = manager.get(rootId);
    const first = manager.fork(rootId, root.turns[1]!.lastMessageId!);
    await manager.send(first.id, "first fork");
    const second = manager.fork(rootId, root.turns[2]!.lastMessageId!);
    return { root, first: manager.get(first.id), second };
  }

  /** An engine that gives each fork its own engine session, as a real engine does. */
  function forkingEngine(): FakeEngine {
    return new FakeEngine((request, turnNumber) =>
      FakeEngine.answer(request, `answer ${String(turnNumber)}`).map((event) =>
        event.kind === "turn_finished" && request.history.kind === "fork"
          ? { ...event, engineSessionId: `fork-${String(turnNumber)}` }
          : event,
      ),
    );
  }

  test("the oldest fork takes the place of the main line, with the turns that it shared", async () => {
    const manager = createManager(new FakeEngine());
    const { root, first, second } = await chatWithForks(manager);
    manager.rename(root.id, "Trip plans");
    manager.setArchived(root.id, true);
    events = [];

    expect(manager.deleteBranch(root.id)).toEqual({ deleted: [root.id], heirId: first.id });
    const heir = manager.get(first.id);
    expect(heir).toMatchObject({ parentId: null, forkAtMessageId: null, title: "Trip plans", archived: true });
    // The heir takes the chat's name, with its lock, and not the name of the old fork.
    expect(heir).toMatchObject({ titleByHand: true, autoNames: [], forkName: null });
    expect(heir.turns.map((turn) => turn.userText)).toEqual(["one", "two", "first fork"]);
    expect(heir.turns.map((turn) => turn.ranIn)).toEqual([
      { sessionId: root.id, turnIndex: 0, engineSessionId: root.engineSessionId },
      { sessionId: root.id, turnIndex: 1, engineSessionId: root.engineSessionId },
      { sessionId: first.id, turnIndex: 0, engineSessionId: null },
    ]);
    // The later fork takes the turn after the heir's fork point, and forks from the heir there.
    expect(manager.get(second.id)).toMatchObject({ parentId: first.id, forkAtMessageId: first.forkAtMessageId });
    expect(manager.get(second.id).turns.map((turn) => turn.userText)).toEqual(["three"]);
    expect(manager.branchTurns(second.id).map((turn) => turn.userText)).toEqual(["one", "two", "three"]);
    expect(events.map((event) => event.kind)).toEqual(["session_deleted"]);
    expect(events[0]).toMatchObject({ sessionId: root.id, heirId: first.id });
    expect(createManager(new FakeEngine(), { firstId: 100 }).list()).toHaveLength(2);
  });

  test("two later forks share the turns between them once: the later one forks from the earlier one", async () => {
    const manager = createManager(new FakeEngine());
    const { root, first, second } = await chatWithForks(manager);
    await manager.send(root.id, "four");
    const last = manager.fork(root.id, manager.get(root.id).turns[3]!.lastMessageId!);

    manager.deleteBranch(root.id);
    expect(manager.get(second.id)).toMatchObject({ parentId: first.id, forkAtMessageId: first.forkAtMessageId });
    expect(manager.get(last.id)).toMatchObject({ parentId: second.id, forkAtMessageId: root.turns[2]!.lastMessageId });
    expect(manager.get(last.id).turns.map((turn) => turn.userText)).toEqual(["four"]);
    expect(manager.branchTurns(last.id).map((turn) => turn.userText)).toEqual(["one", "two", "three", "four"]);
  });

  test("a fork at the same answer as a later fork forks from it, takes no turn, and is no parent of a later fork", async () => {
    const manager = createManager(new FakeEngine());
    const { root, second } = await chatWithForks(manager);
    const twin = manager.fork(root.id, root.turns[2]!.lastMessageId!);
    await manager.send(twin.id, "twin");
    await manager.send(root.id, "four");
    const last = manager.fork(root.id, manager.get(root.id).turns[3]!.lastMessageId!);
    manager.deleteBranch(root.id);
    expect(manager.get(twin.id)).toMatchObject({ parentId: second.id, forkAtMessageId: root.turns[2]!.lastMessageId });
    expect(manager.get(twin.id).turns.map((turn) => turn.userText)).toEqual(["twin"]);
    expect(manager.get(last.id)).toMatchObject({ parentId: second.id, forkAtMessageId: root.turns[2]!.lastMessageId });
    expect(manager.branchTurns(last.id).map((turn) => turn.userText)).toEqual(["one", "two", "three", "four"]);
  });

  test("a later delete names the gone branches whose snapshots its dropped turns kept", async () => {
    const manager = createManager(new FakeEngine());
    const { root, first, second } = await chatWithForks(manager);
    manager.deleteBranch(root.id);
    events = [];
    // The second fork took the third turn of the first branch, and no other branch holds it.
    manager.delete(second.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ sessionId: second.id, snapshotsOf: [root.id] });
    events = [];
    manager.delete(first.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ sessionId: first.id, snapshotsOf: [root.id] });
  });

  test("a second delete keeps where each moved turn first ran", async () => {
    const engine = forkingEngine();
    const manager = createManager(engine);
    const { root, first, second } = await chatWithForks(manager);
    const last = manager.fork(first.id, first.turns[0]!.lastMessageId!);
    manager.deleteBranch(root.id);
    const heir = manager.get(first.id);

    // The second fork is older than the last one, and shares the first two turns.
    expect(manager.deleteBranch(first.id).heirId).toBe(second.id);
    expect(manager.get(second.id).turns.map((turn) => turn.ranIn)).toEqual([
      { sessionId: root.id, turnIndex: 0, engineSessionId: root.engineSessionId },
      { sessionId: root.id, turnIndex: 1, engineSessionId: root.engineSessionId },
      { sessionId: root.id, turnIndex: 2, engineSessionId: root.engineSessionId },
    ]);
    expect(manager.get(last.id)).toMatchObject({ parentId: second.id, forkAtMessageId: root.turns[1]!.lastMessageId });
    expect(manager.get(last.id).turns.map((turn) => turn.ranIn)).toEqual([
      { sessionId: first.id, turnIndex: 0, engineSessionId: heir.engineSessionId },
    ]);
    await manager.send(last.id, "last fork");
    expect(engine.requests.at(-1)?.history).toEqual({
      kind: "fork",
      fromEngineSessionId: heir.engineSessionId,
      atMessageId: first.turns[0]!.lastMessageId!,
    });
  });

  test("an unseen moved turn makes the turns after it unseen too", async () => {
    const manager = createManager(new FakeEngine());
    const { root, first } = await chatWithForks(manager);
    manager.markSeen(root.id, 1);
    manager.markSeen(first.id, 1);
    manager.deleteBranch(root.id);
    expect(manager.get(first.id).seenTurns).toBe(1);
  });

  test("a chat moved from a deleted fork names the heir, and a fork point that the branch lost takes the whole branch", async () => {
    const manager = createManager(new FakeEngine());
    const { root, first } = await chatWithForks(manager);
    const lost = manager.fork(first.id, "no-such-answer");
    const nested = manager.fork(lost.id, "no-such-answer");
    const moved = manager.createMovedBranch(
      first.id,
      { engineSessionId: first.engineSessionId, atMessageId: first.turns[0]!.lastMessageId! },
      { startFolder: "/vault", clone: "clone-1" },
    );

    expect(manager.deleteBranch(first.id).heirId).toBe(lost.id);
    expect(manager.get(moved.id).forkedFrom?.sessionId).toBe(lost.id);
    expect(manager.get(lost.id)).toMatchObject({ parentId: root.id, forkAtMessageId: first.forkAtMessageId });
    expect(manager.get(lost.id).turns.map((turn) => turn.userText)).toEqual(["first fork"]);
    expect(manager.get(nested.id).parentId).toBe(lost.id);
  });

  test("a fork keeps its fork point when the heir took that turn", async () => {
    const manager = createManager(new FakeEngine());
    const { root, first } = await chatWithForks(manager);
    const early = manager.fork(root.id, root.turns[0]!.lastMessageId!);
    manager.deleteBranch(root.id);
    expect(manager.get(early.id)).toMatchObject({ parentId: first.id, forkAtMessageId: root.turns[0]!.lastMessageId });
    expect(manager.get(early.id).turns).toEqual([]);
  });

  test("a fork with no history of its branch takes its place only when no other fork shares the history", async () => {
    const manager = createManager(new FakeEngine());
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "one");
    const fresh = await manager.retry(rootId, 0);
    await waitUntil(() => !manager.isActive(fresh.id));
    const sharing = manager.fork(rootId, manager.get(rootId).turns[0]!.lastMessageId!);

    expect(manager.deleteBranch(rootId).heirId).toBe(sharing.id);
    expect(manager.get(fresh.id)).toMatchObject({ parentId: sharing.id, forkAtMessageId: null });

    expect(manager.deleteBranch(sharing.id).heirId).toBe(fresh.id);
    expect(manager.get(fresh.id)).toMatchObject({ parentId: null, forkAtMessageId: null });
    expect(manager.get(fresh.id).turns.map((turn) => turn.userText)).toEqual(["one"]);
    expect(manager.get(fresh.id).turns.every((turn) => turn.ranIn === undefined)).toBe(true);
  });

  test("a fork of a fork takes the middle fork's place under its parent", async () => {
    const manager = createManager(new FakeEngine());
    const { root, first } = await chatWithForks(manager);
    const last = manager.fork(first.id, first.turns[0]!.lastMessageId!);
    await manager.send(last.id, "last fork");

    expect(manager.deleteBranch(first.id).heirId).toBe(last.id);
    expect(manager.get(last.id)).toMatchObject({ parentId: root.id, forkAtMessageId: first.forkAtMessageId });
    expect(manager.branchTurns(last.id).map((turn) => turn.userText)).toEqual([
      "one",
      "two",
      "first fork",
      "last fork",
    ]);
  });

  test("a fork with no turn yet goes on from the engine session where its last moved turn ran", async () => {
    const engine = forkingEngine();
    const manager = createManager(engine);
    const { root, second } = await chatWithForks(manager);
    manager.deleteBranch(root.id);
    // The moved turns are its activity, so the chat keeps its place in the list.
    expect(manager.get(second.id).lastTurnAt).toBe(root.turns[2]!.at);

    await manager.send(second.id, "second fork");
    expect(engine.requests.at(-1)?.history).toEqual({
      kind: "fork",
      fromEngineSessionId: root.engineSessionId,
      atMessageId: root.turns[2]!.lastMessageId!,
    });
    await manager.send(second.id, "and on");
    expect(engine.requests.at(-1)?.history).toEqual({
      kind: "continue",
      engineSessionId: manager.get(second.id).engineSessionId,
    });
  });

  test("the heir goes on in its own engine session, and a fork or a retry at a moved turn uses the session where it ran", async () => {
    const engine = forkingEngine();
    const manager = createManager(engine);
    const { root, first } = await chatWithForks(manager);
    manager.deleteBranch(root.id);

    await manager.send(first.id, "more");
    expect(engine.requests.at(-1)?.history).toEqual({ kind: "continue", engineSessionId: first.engineSessionId });
    const fork = manager.fork(first.id, root.turns[0]!.lastMessageId!);
    expect(fork.forkFromEngineSessionId).toBe(root.engineSessionId);
    expect(manager.historyPointAt(first.id, root.turns[1]!.lastMessageId!).engineSessionId).toBe(root.engineSessionId);
    expect(manager.historyPointAt(first.id, "no-such-answer").engineSessionId).toBe(first.engineSessionId);
    await manager.send(fork.id, "from the start");
    expect(manager.retryPoint(first.id, 1)).toEqual({
      engineSessionId: root.engineSessionId,
      atMessageId: root.turns[0]!.lastMessageId!,
    });
    expect(manager.retryPoint(fork.id, 0)).toEqual({
      engineSessionId: root.engineSessionId,
      atMessageId: root.turns[0]!.lastMessageId!,
    });
  });

  test("the heir keeps the chat's references, and the moved turns keep their seen state", async () => {
    const manager = createManager(new FakeEngine());
    const { root, first, second } = await chatWithForks(manager);
    manager.markSeen(root.id, 3);
    manager.markSeen(first.id, 1);
    const reporter = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: "/vault/Projects/p/repos/clone-0",
      source: "web",
      reportsTo: root.id,
    });
    const successor = newAssistantSession(manager);
    manager.continueFrom(successor, root.id, "Goal: go on.");

    manager.deleteBranch(root.id);
    expect(manager.get(reporter.id).reportsTo).toBe(first.id);
    expect(manager.get(successor).continuedFrom).toBe(first.id);
    expect(manager.get(first.id).seenTurns).toBe(3);
    // The empty fork had no turn to see; the moved turn was seen in its old branch.
    expect(manager.get(second.id).seenTurns).toBe(1);
  });

  test("a fork name stays with its fork, and the first branch takes a name too", async () => {
    const manager = createManager(new FakeEngine());
    const { root, first } = await chatWithForks(manager);
    manager.nameFork(first.id, "Plan B");
    manager.deleteBranch(root.id);
    expect(manager.get(first.id).forkName).toBe("Plan B");
    expect(manager.nameFork(first.id, "Plan A").forkName).toBe("Plan A");
  });

  test("a branch with no fork goes as a whole chat", () => {
    const manager = createManager(new FakeEngine());
    const rootId = newAssistantSession(manager);
    expect(manager.deleteBranch(rootId)).toEqual({ deleted: [rootId], heirId: null });
    expect(manager.list()).toEqual([]);
  });

  /** An engine that waits on a message "long work" until the test lets it go, and answers the rest at once. */
  function gatedEngine(): { engine: FakeEngine; release: () => void } {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const engine = new FakeEngine(async function* (request, turnNumber) {
      if (request.prompt === "long work") await gate;
      yield* FakeEngine.answer(request, `answer ${String(turnNumber)}`);
    });
    return { engine, release };
  }

  test("a branch is not deleted while a turn runs in it", async () => {
    const { engine, release } = gatedEngine();
    const manager = createManager(engine);
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "one");
    manager.fork(rootId, manager.get(rootId).turns[0]!.lastMessageId!);
    const turn = manager.send(rootId, "long work");
    for (let attempt = 0; attempt < 200 && !manager.isTurnRunning(rootId); attempt += 1) await Bun.sleep(5);

    expect(() => manager.deleteBranch(rootId)).toThrow("Eva is still working");
    expect(manager.list()).toHaveLength(2);
    release();
    await turn;
  });

  test("a branch is deleted while a turn runs in one of its forks, and the turn ends in the fork (issue 1312)", async () => {
    const { engine, release } = gatedEngine();
    const manager = createManager(engine);
    const rootId = newAssistantSession(manager);
    for (const text of ["one", "two"]) await manager.send(rootId, text);
    const fork = manager.fork(rootId, manager.get(rootId).turns[1]!.lastMessageId!);
    const turn = manager.send(fork.id, "long work");
    for (let attempt = 0; attempt < 200 && !manager.isTurnRunning(fork.id); attempt += 1) await Bun.sleep(5);
    expect(manager.runningTurns().turns[0]?.message?.turnIndex).toBe(0);

    expect(manager.deleteBranch(rootId)).toEqual({ deleted: [rootId], heirId: fork.id });
    // The fork took the two turns of the main line, so the running turn is now its third.
    expect(manager.runningTurns().turns[0]?.message?.turnIndex).toBe(2);
    release();
    await turn;
    expect(manager.get(fork.id).turns.map((recorded) => recorded.userText)).toEqual(["one", "two", "long work"]);
    // Its vault snapshots carry the index where it started, so an undo still finds them.
    expect(manager.get(fork.id).turns[2]?.ranIn).toEqual({ sessionId: fork.id, turnIndex: 0, engineSessionId: null });
  });

  test("the step details of the moved turns go with them", async () => {
    const engine = new FakeEngine((request, turnNumber) => [
      {
        kind: "tool_started",
        toolUseId: `tool-${String(turnNumber)}`,
        name: "Read",
        category: "tool",
        summary: "Read x",
        input: "x",
      },
      { kind: "tool_finished", toolUseId: `tool-${String(turnNumber)}`, output: "a.txt", isError: false },
      ...FakeEngine.answer(request, `answer ${String(turnNumber)}`),
    ]);
    const manager = createManager(engine);
    const { root, first } = await chatWithForks(manager);
    manager.deleteBranch(root.id);
    const details = new StepDetailsStore(join(folder, "step-details"));
    expect(details.get(first.id, "tool-1")?.output).toBe("a.txt");
    expect(details.get(root.id, "tool-1")).toBeNull();
  });

  test("a Project branch forgets only the snapshots that no branch still uses", async () => {
    const forgotten: string[] = [];
    const projectPreparer: TurnPreparer = {
      ...preparer,
      snapshot: () => Promise.resolve(true),
      // A failed restore keeps the retry's pending restore, which names a snapshot of the deleted branch.
      restore: () => Promise.reject(new Error("git broke")),
      forget: (_session, ids) => forgotten.push(...ids),
    };
    const manager = createManager(new FakeEngine(), { projectPreparer });
    const rootId = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: "/vault/Projects/p/repos/clone-0",
      source: "web",
      projectId: "p",
      clone: "clone-0",
    }).id;
    for (const text of ["one", "two", "three"]) await manager.send(rootId, text);
    const root = manager.get(rootId);
    // An undo retry of the third turn forks at the second answer, and waits to bring back the files.
    const retry = await manager.retry(rootId, 2, "undo");
    await waitUntil(() => !manager.isActive(retry.id));
    expect(manager.get(retry.id).pendingRestore).toBe(root.turns[2]!.startSnapshot);
    const fork = manager.fork(rootId, root.turns[0]!.lastMessageId!);

    expect(manager.deleteBranch(rootId).heirId).toBe(retry.id);
    const kept = [root.turns[0]!, root.turns[1]!].flatMap((turn) => [turn.startSnapshot, turn.endSnapshot]);
    expect(forgotten.some((id) => kept.includes(id))).toBe(false);
    expect(forgotten).toContain(root.turns[2]!.endSnapshot!);
    expect(forgotten).not.toContain(root.turns[2]!.startSnapshot);
    expect(manager.get(fork.id).parentId).toBe(retry.id);
  });
});

describe("approvals", () => {
  test("an engine's permission ask becomes an event, and the first answer wins", async () => {
    const answers: string[] = [];
    const engine = new FakeEngine(async function* (request) {
      answers.push(await request.requestApproval({ requestId: "ignored", toolName: "Bash", summary: "rm -rf build" }));
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine);
    manager.subscribe((event) => {
      if (event.kind === "approval_needed") {
        manager.answerApproval(event.requestId, "allow");
        manager.answerApproval(event.requestId, "deny");
      }
    });
    await manager.send(newAssistantSession(manager), "go");
    expect(answers).toEqual(["allow"]);
    expect(events.find((event) => event.kind === "approval_needed")).toMatchObject({
      toolName: "Bash",
      summary: "rm -rf build",
    });
    expect(events.filter((event) => event.kind === "approval_resolved")).toMatchObject([
      { answer: "allow", timedOut: false },
    ]);
  });

  test("the categories of a request reach the event and the pending list, and the engine reads the live levels (#914)", async () => {
    let levels: OutwardActionLevels = { ...defaultOutwardActionLevels };
    const seen: string[] = [];
    const engine = new FakeEngine(async function* (request) {
      seen.push(request.outwardActionLevels().pushCode);
      await request.requestApproval({
        requestId: "x",
        toolName: "Bash",
        summary: "git push",
        categories: ["pushCode"],
      });
      seen.push(request.outwardActionLevels().pushCode);
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine, { outwardActionLevels: () => levels });
    const turn = manager.send(newAssistantSession(manager), "go");
    while (manager.pendingApprovals().length === 0) await Bun.sleep(5);
    expect(manager.pendingApprovals()[0]?.categories).toEqual(["pushCode"]);
    expect(events.find((event) => event.kind === "approval_needed")).toMatchObject({ categories: ["pushCode"] });
    levels = { ...levels, pushCode: "allow" };
    manager.answerApproval(manager.pendingApprovals()[0]?.requestId ?? "", "allow");
    await turn;
    expect(seen).toEqual(["ask", "allow"]);
  });

  test("an ask that nobody answers is denied after the timeout", async () => {
    const answers: string[] = [];
    const engine = new FakeEngine(async function* (request) {
      answers.push(await request.requestApproval({ requestId: "x", toolName: "Bash", summary: "push" }));
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine, { permissionTimeoutMs: 20 });
    await manager.send(newAssistantSession(manager), "go");
    expect(answers).toEqual(["deny"]);
    const resolved = events.find((event) => event.kind === "approval_resolved");
    expect(resolved).toMatchObject({ answer: "deny", timedOut: true });
    expect(resolved !== undefined && "stopped" in resolved).toBe(false);
  });

  test("a scheduled run's permission waits past the time to answer, so one late tap still acts (#1405)", async () => {
    const answers: string[] = [];
    const engine = new FakeEngine(async function* (request) {
      answers.push(await request.requestApproval({ requestId: "x", toolName: "gmail_send", summary: "send" }));
      yield* FakeEngine.answer(request, "sent");
    });
    const manager = createManager(engine, {
      permissionTimeoutMs: 20,
      turnCapMs: 5_000,
      scheduledAnswerMarginMs: 1_000,
    });
    const sessionId = newAssistantSession(manager);
    const run = manager.sendWithResult(sessionId, "Send the chase email.", "schedule");
    await waitUntil(() => manager.pendingApprovals().length === 1);
    // Far past the 20 ms of the setting: nobody watches a scheduled run.
    await Bun.sleep(150);
    manager.answerApproval(manager.pendingApprovals()[0]?.requestId ?? "", "allow");
    expect(await run).toBeNull();
    expect(manager.get(sessionId).turns.at(-1)?.answerText).toBe("sent");
    expect(answers).toEqual(["allow"]);
  });

  test("a scheduled run's permission with no answer ends before the cap, so the run can still tell the person (#1405)", async () => {
    const answers: string[] = [];
    const engine = new FakeEngine(async function* (request) {
      answers.push(await request.requestApproval({ requestId: "x", toolName: "gmail_send", summary: "send" }));
      yield* FakeEngine.answer(request, "Not sent. The draft is below.");
    });
    const manager = createManager(engine, { permissionTimeoutMs: 20, turnCapMs: 400, scheduledAnswerMarginMs: 200 });
    const started = Date.now();
    const sessionId = newAssistantSession(manager);
    const failure = await manager.sendWithResult(sessionId, "Send the chase email.", "schedule");
    expect(Date.now() - started).toBeGreaterThanOrEqual(150);
    expect(answers).toEqual(["deny"]);
    expect(failure).toBeNull();
    expect(manager.get(sessionId).turns.at(-1)?.answerText).toBe("Not sent. The draft is below.");
    expect(events.find((event) => event.kind === "approval_resolved")).toMatchObject({ timedOut: true });
  });

  test("a message of the person in a scheduled run's chat keeps the time to answer (#1405)", async () => {
    const answers: string[] = [];
    const engine = new FakeEngine(async function* (request) {
      answers.push(await request.requestApproval({ requestId: "x", toolName: "gmail_send", summary: "send" }));
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine, {
      permissionTimeoutMs: 20,
      turnCapMs: 5_000,
      scheduledAnswerMarginMs: 1_000,
    });
    const started = Date.now();
    await manager.sendWithResult(newAssistantSession(manager), "send it", "api");
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(answers).toEqual(["deny"]);
  });

  test("a scheduled run never waits less than the time to answer, also late in its turn (#1405)", async () => {
    const answers: string[] = [];
    const engine = new FakeEngine(async function* (request) {
      answers.push(await request.requestApproval({ requestId: "x", toolName: "gmail_send", summary: "send" }));
      yield* FakeEngine.answer(request, "done");
    });
    // The margin is past the whole cap, so the scheduled wait has no time left.
    const manager = createManager(engine, {
      permissionTimeoutMs: 100,
      turnCapMs: 5_000,
      scheduledAnswerMarginMs: 10_000,
    });
    const sessionId = newAssistantSession(manager);
    const run = manager.sendWithResult(sessionId, "Send the chase email.", "schedule");
    await waitUntil(() => manager.pendingApprovals().length === 1);
    await Bun.sleep(40);
    manager.answerApproval(manager.pendingApprovals()[0]?.requestId ?? "", "allow");
    await run;
    expect(answers).toEqual(["allow"]);
  });

  test("a turn with a message of the person and a scheduled one keeps the time to answer (#1405)", async () => {
    const answers: string[] = [];
    const engine = new FakeEngine(async function* (request) {
      answers.push(await request.requestApproval({ requestId: "x", toolName: "gmail_send", summary: "send" }));
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine, {
      permissionTimeoutMs: 20,
      turnCapMs: 5_000,
      scheduledAnswerMarginMs: 1_000,
    });
    const sessionId = newAssistantSession(manager);
    const started = Date.now();
    const both = [
      manager.send(sessionId, "Send the chase email.", "schedule"),
      manager.send(sessionId, "and cc me", "api"),
    ];
    await Promise.all(both);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(answers).toEqual(["deny"]);
  });

  test("a question form of a scheduled run keeps its own time to answer (#1405)", async () => {
    const outcomes: unknown[] = [];
    const engine = new FakeEngine(async function* (request) {
      outcomes.push(
        await request.askQuestions("AskUserQuestion", [
          {
            question: "Which?",
            header: "Pick",
            options: [
              { label: "A", description: "a" },
              { label: "B", description: "b" },
            ],
            multiSelect: false,
          },
        ]),
      );
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine, {
      questionTimeoutMs: 20,
      turnCapMs: 5_000,
      scheduledAnswerMarginMs: 1_000,
    });
    const started = Date.now();
    await manager.sendWithResult(newAssistantSession(manager), "Plan my day.", "schedule");
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(outcomes).toEqual(["expired"]);
  });
  function askingManager(
    answers: string[],
    overrides: {
      permissionTimeoutMs?: number;
      turnTimeoutMs?: number;
      turnCapMs?: number;
      engine?: FakeEngine;
      /**
       * The mode waits for it before it asks, as for a vault pull. A function, so that a wait starts
       * in the mode, after the turn clock: a wait that starts earlier can end before the time limit
       * on a slow runner, and the open question then pauses the clock (#1160).
       */
      beforeAsk?: () => Promise<void>;
    } = {},
  ): SessionManager {
    const asking: TurnPreparer = {
      prepare: async (session, context) => {
        await overrides.beforeAsk?.();
        answers.push(await context.ask("Trust this repository", "example"));
        return preparer.prepare(session, context);
      },
      afterTurn: () => Promise.resolve(null),
    };
    let nextId = 0;
    const manager = new SessionManager({
      engines: [overrides.engine ?? new FakeEngine()],
      store: new SessionStore(join(folder, "sessions.json"), { now: () => new Date("2026-10-14T12:00:00Z") }),
      preparers: { assistant: asking, project: asking, specialist: asking },
      now: () => new Date("2026-10-14T12:00:00Z"),
      newId: () => {
        nextId += 1;
        return `id-${String(nextId)}`;
      },
      redactor: new Redactor(),
      gatherMs: 5,
      answerTimeouts: () => ({ permissionMs: overrides.permissionTimeoutMs ?? 30_000, questionMs: null }),
      turnTimeoutMs: overrides.turnTimeoutMs ?? 30_000,
      turnCapMs: overrides.turnCapMs ?? 60_000,
    });
    manager.subscribe((event) => events.push(event));
    return manager;
  }

  test("a mode's question that nobody answers tells the mode it expired, not that the person said no", async () => {
    const answers: string[] = [];
    const manager = askingManager(answers, { permissionTimeoutMs: 20 });
    await manager.send(newAssistantSession(manager), "go");
    expect(answers).toEqual(["expired"]);
  });

  test("a stop ends a mode's open question as expired at once", async () => {
    const answers: string[] = [];
    const manager = askingManager(answers);
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "go");
    for (let attempt = 0; attempt < 200 && !events.some((event) => event.kind === "approval_needed"); attempt += 1) {
      await Bun.sleep(5);
    }
    expect(manager.stop(sessionId)).toBe(true);
    await turn;
    expect(answers).toEqual(["expired"]);
    // A front end says "Stopped", not "timed out", for a question that the stop closed.
    expect(events.find((event) => event.kind === "approval_resolved")).toMatchObject({
      answer: "deny",
      timedOut: true,
      stopped: true,
    });
  });

  test("a stop before the mode asks expires the question at once, and the engine never starts", async () => {
    const answers: string[] = [];
    let pulled = (): void => undefined;
    const beforeAsk = new Promise<void>((resolve) => {
      pulled = resolve;
    });
    const engine = new FakeEngine();
    const manager = askingManager(answers, { engine, beforeAsk: () => beforeAsk });
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "go");
    await waitUntil(() => manager.isTurnRunning(sessionId));
    expect(manager.stop(sessionId)).toBe(true);
    pulled();
    await turn;
    expect(answers).toEqual(["expired"]);
    expect(events.some((event) => event.kind === "approval_needed")).toBe(false);
    expect(manager.pendingApprovals()).toEqual([]);
    expect(engine.requests).toEqual([]);
    expect(manager.get(sessionId).turns).toMatchObject([{ failure: "The turn stopped before the engine started." }]);
  });

  test("a stop and then a time-out while the mode prepares says that the person stopped the turn", async () => {
    let sessionId = "";
    // The stop comes in the tick that starts the clock, so it always comes before the time-out.
    const beforeAsk = (): Promise<void> => {
      manager.stop(sessionId);
      return Bun.sleep(60);
    };
    const manager = askingManager([], { beforeAsk, turnTimeoutMs: 20 });
    sessionId = newAssistantSession(manager);
    // A slow runner: the event loop stalls before the turn clock starts.
    manager.subscribe((event) => {
      if (event.kind === "turn_started") Bun.sleepSync(80);
    });
    await manager.send(sessionId, "go");
    expect(manager.get(sessionId).turns).toMatchObject([{ failure: "The turn stopped before the engine started." }]);
  });

  test("a time-out while the mode prepares says so, not that someone stopped the turn", async () => {
    const answers: string[] = [];
    const engine = new FakeEngine();
    const manager = askingManager(answers, { engine, beforeAsk: () => Bun.sleep(60), turnTimeoutMs: 20 });
    // A slow runner: the event loop stalls before the turn clock starts.
    manager.subscribe((event) => {
      if (event.kind === "turn_started") Bun.sleepSync(80);
    });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "go");
    expect(answers).toEqual(["expired"]);
    expect(engine.requests).toEqual([]);
    expect(manager.get(sessionId).turns).toMatchObject([
      { failure: "The turn ran past its time limit before the engine started." },
    ]);
  });

  test("a mode's question that the person answers gets that answer", async () => {
    const answers: string[] = [];
    const manager = askingManager(answers);
    manager.subscribe((event) => {
      if (event.kind === "approval_needed") manager.answerApproval(event.requestId, "allow");
    });
    await manager.send(newAssistantSession(manager), "go");
    expect(answers).toEqual(["allow"]);
  });

  test("lists the approvals that wait for an answer, redacted, so a front end that reconnects sees them", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value-123");
    const engine = new FakeEngine(async function* (request) {
      await request.requestApproval({ requestId: "x", toolName: "Bash", summary: "echo the-secret-value-123" });
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine, { redactor });
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "go");
    while (manager.pendingApprovals().length === 0) await Bun.sleep(5);
    const [pending] = manager.pendingApprovals();
    expect(pending).toEqual({
      requestId: expect.any(String) as string,
      sessionId,
      toolName: "Bash",
      summary: "echo [redacted]",
    });
    manager.answerApproval(pending?.requestId ?? "", "allow");
    await turn;
    expect(manager.pendingApprovals()).toEqual([]);
  });
});

describe("questions of the model", () => {
  const question = {
    question: "Which format the-secret-value-123?",
    header: "Format",
    options: [
      { label: "Talk", description: "One to one." },
      { label: "Form the-secret-value-123", description: "With scores." },
    ],
    multiSelect: false,
  };

  function questionManager(
    outcomes: unknown[],
    overrides: {
      questionTimeoutMs?: number | null;
      permissionTimeoutMs?: number;
      turnTimeoutMs?: number;
      turnCapMs?: number;
    } = {},
  ): SessionManager {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value-123");
    const engine = new FakeEngine(async function* (request) {
      outcomes.push(await request.askQuestions("AskUserQuestion", [question]));
      yield* FakeEngine.answer(request, "done");
    });
    return createManager(engine, { redactor, ...overrides });
  }

  test("the questions reach every front end redacted, and the answers reach the engine", async () => {
    const outcomes: unknown[] = [];
    const manager = questionManager(outcomes);
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "go");
    await waitUntil(() => manager.pendingApprovals().length === 1);
    const redactedQuestion = {
      question: "Which format [redacted]?",
      header: "Format",
      options: [
        { label: "Talk", description: "One to one." },
        { label: "Form [redacted]", description: "With scores." },
      ],
      multiSelect: false,
    };
    const [pending] = manager.pendingApprovals();
    expect(pending).toEqual({
      requestId: expect.any(String) as string,
      sessionId,
      toolName: "AskUserQuestion",
      summary: "Which format [redacted]?",
      questions: [redactedQuestion],
    });
    expect(events.find((event) => event.kind === "approval_needed")).toMatchObject({
      summary: "Which format [redacted]?",
      questions: [redactedQuestion],
    });
    manager.answerApproval(pending?.requestId ?? "", "allow", [{ selected: [1], other: "my the-secret-value-123" }]);
    await turn;
    // The engine gets the person's own text; the front ends get it redacted.
    expect(outcomes).toEqual([[{ selected: [1], other: "my the-secret-value-123" }]]);
    expect(events.filter((event) => event.kind === "approval_resolved")).toMatchObject([
      { answer: "allow", timedOut: false, answers: [{ selected: [1], other: "my [redacted]" }] },
    ]);
  });

  test("a skip declines, and a question that nobody answers expires", async () => {
    const outcomes: unknown[] = [];
    const manager = questionManager(outcomes);
    manager.subscribe((event) => {
      if (event.kind === "approval_needed") manager.answerApproval(event.requestId, "deny");
    });
    await manager.send(newAssistantSession(manager), "go");
    const late: unknown[] = [];
    const lateManager = questionManager(late, { questionTimeoutMs: 20 });
    await lateManager.send(newAssistantSession(lateManager), "go");
    expect([...outcomes, ...late]).toEqual(["declined", "expired"]);
  });

  test("a question has its own limit: with none, it waits past the limit of a permission (#938)", async () => {
    const outcomes: unknown[] = [];
    const manager = questionManager(outcomes, { permissionTimeoutMs: 20, questionTimeoutMs: null });
    const turn = manager.send(newAssistantSession(manager), "go");
    await waitUntil(() => manager.pendingApprovals().length === 1);
    await Bun.sleep(80);
    expect(manager.pendingApprovals()).toHaveLength(1);
    manager.answerApproval(manager.pendingApprovals()[0]?.requestId ?? "", "allow", [{ selected: [0] }]);
    await turn;
    expect(outcomes).toEqual([[{ selected: [0] }]]);
  });

  test("a question with no limit still ends at the cap of the whole turn (#938)", async () => {
    const outcomes: unknown[] = [];
    const manager = questionManager(outcomes, { turnTimeoutMs: 1_000, turnCapMs: 40 });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "go");
    expect(outcomes).toEqual(["expired"]);
    expect(manager.pendingApprovals()).toEqual([]);
  });

  test("a question with no limit ends with its turn, so no dead question stays open (#938)", async () => {
    const outcomes: unknown[] = [];
    const engine = new FakeEngine(async function* (request) {
      // An engine that crashes while its question waits: the stream ends, the callback never returns.
      void request.askQuestions("AskUserQuestion", [question]).then((outcome) => outcomes.push(outcome));
      await waitUntil(() => events.some((event) => event.kind === "approval_needed"));
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine);
    await manager.send(newAssistantSession(manager), "go");
    expect(manager.pendingApprovals()).toEqual([]);
    await waitUntil(() => outcomes.length === 1);
    expect(outcomes).toEqual(["expired"]);
  });

  test("the time that a turn waits for an answer does not count toward the turn's limit (#938)", async () => {
    const outcomes: unknown[] = [];
    const manager = questionManager(outcomes, { turnTimeoutMs: 40 });
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "go");
    await waitUntil(() => manager.pendingApprovals().length === 1);
    await Bun.sleep(100);
    manager.answerApproval(manager.pendingApprovals()[0]?.requestId ?? "", "allow", [{ selected: [0] }]);
    await turn;
    expect(outcomes).toEqual([[{ selected: [0] }]]);
    expect(manager.get(sessionId).turns).toMatchObject([{ failure: null }]);
  });

  test("an answer that does not fit the questions is refused, and the question stays open", async () => {
    const outcomes: unknown[] = [];
    const manager = questionManager(outcomes);
    const turn = manager.send(newAssistantSession(manager), "go");
    await waitUntil(() => manager.pendingApprovals().length === 1);
    const requestId = manager.pendingApprovals()[0]?.requestId ?? "";
    const wrong = [
      undefined,
      [],
      [{ selected: [0] }, { selected: [1] }],
      [{ selected: [2] }],
      [{ selected: [0, 1] }],
      [{ selected: [] }],
      [{ selected: [], other: "  " }],
    ];
    for (const answers of wrong) {
      // A plain allow is how an old page answers: it must not bring back the empty answer of issue #544.
      expect(() => manager.answerApproval(requestId, "allow", answers)).toThrow(
        expect.objectContaining({ code: "approval_invalid" }) as unknown,
      );
    }
    expect(manager.pendingApprovals()).toHaveLength(1);
    manager.answerApproval(requestId, "allow", [{ selected: [0] }]);
    await turn;
    expect(outcomes).toEqual([[{ selected: [0] }]]);
  });

  test("answers for a plain approval are refused", async () => {
    const engine = new FakeEngine(async function* (request) {
      await request.requestApproval({ requestId: "x", toolName: "Bash", summary: "git push" });
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine);
    const turn = manager.send(newAssistantSession(manager), "go");
    await waitUntil(() => manager.pendingApprovals().length === 1);
    const requestId = manager.pendingApprovals()[0]?.requestId ?? "";
    expect(() => manager.answerApproval(requestId, "allow", [{ selected: [0] }])).toThrow(
      expect.objectContaining({ code: "approval_invalid" }) as unknown,
    );
    manager.answerApproval(requestId, "allow");
    await turn;
  });
});

describe("background tasks", () => {
  test("a front end that missed the events reads the tasks of a running turn, in their last state", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value");
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const manager = createManager(
      new FakeEngine(async function* (request) {
        yield { kind: "task_changed", taskId: "k1", description: "look", state: "running" };
        yield { kind: "task_changed", taskId: "k1", description: "looked", state: "done" };
        yield { kind: "task_changed", taskId: "k2", description: "echo the-secret-value", state: "running" };
        await released;
        yield* FakeEngine.answer(request, "done");
      }),
      { redactor },
    );
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "go");
    try {
      await waitUntil(() => manager.backgroundTasks().tasks.length === 2);
      // The page drops a snapshot older than an event that it already has.
      expect(manager.backgroundTasks().seq).toBe(events.at(-1)?.seq ?? -1);
      expect(manager.backgroundTasks().tasks).toEqual([
        { taskId: "k1", sessionId, description: "looked", state: "done" },
        { taskId: "k2", sessionId, description: "echo [redacted]", state: "running" },
      ]);
    } finally {
      release();
      await turn;
    }
    expect(manager.backgroundTasks().tasks).toEqual([]);
  });

  test("the end event forgets the tasks, also while the engine stream still closes", async () => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const manager = createManager(
      new FakeEngine(async function* (request) {
        yield { kind: "task_changed", taskId: "k1", description: "look", state: "running" };
        yield* FakeEngine.answer(request, "done");
        await released;
      }),
    );
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "go");
    try {
      await waitUntil(() => events.some((event) => event.kind === "turn_finished"));
      expect(manager.backgroundTasks().tasks).toEqual([]);
    } finally {
      release();
      await turn;
    }
  });

  test("two chats may use the same task id", async () => {
    const releases: (() => void)[] = [];
    const manager = createManager(
      new FakeEngine(async function* (request) {
        yield { kind: "task_changed", taskId: "k1", description: request.prompt, state: "running" };
        await new Promise<void>((resolve) => releases.push(resolve));
        yield* FakeEngine.answer(request, "done");
      }),
    );
    const first = newAssistantSession(manager);
    const second = newAssistantSession(manager);
    const turns = [manager.send(first, "one"), manager.send(second, "two")];
    try {
      await waitUntil(() => releases.length === 2);
      // The second chat's turn ends first: the first chat's task still runs.
      releases[1]?.();
      await turns[1];
      expect(manager.backgroundTasks().tasks).toEqual([
        { taskId: "k1", sessionId: first, description: "one", state: "running" },
      ]);
    } finally {
      for (const release of releases) release();
      await Promise.all(turns);
    }
  });

  test("a stopped turn forgets its tasks", async () => {
    const manager = createManager(
      new FakeEngine(async function* (request) {
        yield { kind: "task_changed", taskId: "k1", description: "look", state: "running" };
        await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve()));
        throw new Error("stopped");
      }),
    );
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "go");
    await waitUntil(() => manager.backgroundTasks().tasks.length === 1);
    manager.stop(sessionId);
    await turn;
    expect(manager.backgroundTasks().tasks).toEqual([]);
  });

  test("a failed turn forgets its tasks, because the engine process ends with the turn", async () => {
    const manager = createManager(
      new FakeEngine(() => [
        { kind: "task_changed", taskId: "k1", description: "look", state: "running" },
        { kind: "turn_failed", reason: "boom" },
      ]),
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "go");
    expect(manager.backgroundTasks().tasks).toEqual([]);
  });
});

describe("running turns", () => {
  test("a front end that missed the events reads the steps of a running turn, redacted", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value");
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const manager = createManager(
      new FakeEngine(async function* (request) {
        yield { kind: "text", text: "First block with the-secret-value.", messageId: "m1" };
        yield { kind: "tool_started", toolUseId: "t1", name: "Bash", category: "command", summary: "ls" };
        await released;
        yield* FakeEngine.answer(request, "done");
      }),
      { redactor },
    );
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "go");
    try {
      await waitUntil(() => events.some((event) => event.kind === "tool_started"));
      // The page replays only the events newer than the snapshot.
      expect(manager.runningTurns().seq).toBe(events.at(-1)?.seq ?? -1);
      expect(manager.runningTurns().turns).toMatchObject([
        {
          sessionId,
          steps: [
            { kind: "message", text: "First block with [redacted].", isError: false, id: "m1" },
            { kind: "command", text: "ls", isError: false, id: "t1" },
          ],
          draft: "",
        },
      ]);
    } finally {
      release();
      await turn;
    }
    expect(manager.runningTurns().turns).toEqual([]);
  });

  test("the snapshot holds the message of a running turn, also before its first step (#804)", async () => {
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
    const turn = manager.send(sessionId, "update the vault", "api", { clientId: "page-1" });
    try {
      await waitUntil(() => events.some((event) => event.kind === "turn_started"));
      expect(manager.runningTurns().turns).toEqual([
        {
          sessionId,
          steps: [],
          draft: "",
          message: {
            userText: "update the vault",
            fromEva: false,
            personText: null,
            projectReports: [],
            turnIndex: 0,
            clientIds: ["page-1"],
            startedAt: "2026-10-14T12:00:00.000Z",
          },
        },
      ]);
    } finally {
      release();
      await turn;
    }
    expect(manager.runningTurns().turns).toEqual([]);
  });

  test("the snapshot holds the sent text of the block that the engine writes now", async () => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const manager = createManager(
      new FakeEngine(async function* (request) {
        yield { kind: "text_delta", text: "Old try ", startsBlock: true };
        yield { kind: "text_delta", text: "Here is ", startsBlock: true };
        yield { kind: "text_delta", text: "the answer so far " };
        await released;
        yield* FakeEngine.answer(request, "Here is the answer so far.");
      }),
    );
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "go");
    try {
      await waitUntil(() => events.filter((event) => event.kind === "text_delta").length === 3);
      expect(manager.runningTurns().turns).toMatchObject([
        { sessionId, steps: [], draft: "Here is the answer so far " },
      ]);
    } finally {
      release();
      await turn;
    }
  });

  test("the end event forgets the steps, also while the engine stream still closes", async () => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const manager = createManager(
      new FakeEngine(async function* (request) {
        yield* FakeEngine.answer(request, "done");
        await released;
      }),
    );
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "go");
    try {
      await waitUntil(() => events.some((event) => event.kind === "turn_finished"));
      expect(manager.runningTurns().turns).toEqual([]);
    } finally {
      release();
      await turn;
    }
  });

  test("a failed turn forgets its steps", async () => {
    const manager = createManager(
      new FakeEngine(() => [
        { kind: "text", text: "partly", messageId: "m1" },
        { kind: "turn_failed", reason: "boom" },
      ]),
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "go");
    expect(manager.runningTurns().turns).toEqual([]);
  });
});

describe("after a turn", () => {
  test("a follow-up of the mode that joins the person's message keeps the person's words apart", async () => {
    followUps = ["continue the skill run", null];
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const manager = createManager(
      new FakeEngine(async function* (request, turnNumber) {
        if (turnNumber === 1) await held;
        yield* FakeEngine.answer(request, "done");
      }),
    );
    const sessionId = newAssistantSession(manager);
    const first = manager.send(sessionId, "start the skill", "api");
    await waitUntil(() => manager.isBusy(sessionId));
    const second = manager.send(sessionId, "and the tests?", "api");
    release();
    await Promise.all([first, second]);
    expect(manager.get(sessionId).turns[1]).toMatchObject({
      userText: "continue the skill run\n\nand the tests?",
      fromEva: false,
      personText: "and the tests?",
    });
  });

  test("a follow-up message from the mode goes to the same session as the next turn", async () => {
    followUps = ["continue the skill run", null];
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "start the skill");
    expect(engine.requests.map((request) => request.prompt)).toEqual(["start the skill", "continue the skill run"]);
    expect(engine.requests[1]?.history.kind).toBe("continue");
  });

  test("a send with a result gives the failure of its own turn, though a later message's turn succeeds", async () => {
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const engine = new FakeEngine(async function* (request, turnNumber) {
      if (turnNumber === 1) {
        await released;
        yield { kind: "turn_failed", reason: "You hit the usage limit." };
        return;
      }
      yield* FakeEngine.answer(request, "ok");
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    const scheduled = manager.sendWithResult(sessionId, "Plan my day.", "schedule");
    await waitUntil(() => engine.requests.length === 1);
    const personal = manager.send(sessionId, "And the weather?", "api");
    release();
    expect(await scheduled).toBe("You hit the usage limit.");
    await personal;
    expect(manager.get(sessionId).turns.map((turn) => turn.failure)).toEqual(["You hit the usage limit.", null]);
  });

  test("a send with a result gives null when the person stopped its turn: a stop is no failure", async () => {
    const engine = new FakeEngine(async function* (request) {
      await new Promise<void>((resolve) => {
        request.signal.addEventListener("abort", () => {
          resolve();
        });
      });
      yield { kind: "turn_failed", reason: "The turn was stopped." };
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    const scheduled = manager.sendWithResult(sessionId, "Plan my day.", "schedule");
    await waitUntil(() => engine.requests.length === 1);
    manager.stop(sessionId);
    expect(await scheduled).toBeNull();
  });

  test("a send with a result gives null for a good turn, though a follow-up of the mode fails", async () => {
    followUps = ["continue the skill run", null];
    const engine = new FakeEngine((request, turnNumber) =>
      turnNumber === 1 ? FakeEngine.answer(request, "ok") : [{ kind: "turn_failed", reason: "offline" }],
    );
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    expect(await manager.sendWithResult(sessionId, "start the skill", "schedule")).toBeNull();
    expect(engine.requests).toHaveLength(2);
  });

  test("a send with a result gives the failure even when the failed turn cannot be saved", async () => {
    const engine = new FakeEngine(() => {
      // A folder where the session list was: each save of the list fails.
      const listPath = join(folder, "sessions.json");
      rmSync(listPath, { force: true });
      mkdirSync(listPath);
      return [{ kind: "turn_failed", reason: "You hit the usage limit." }];
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    expect(await manager.sendWithResult(sessionId, "Plan my day.", "schedule")).toBe("You hit the usage limit.");
    expect(logged.join("\n")).toContain("The work after a turn failed.");
  });

  test("a good answer that cannot be saved is a failure: the result says so, and no follow-up starts", async () => {
    followUps = ["continue the skill run"];
    const engine = new FakeEngine((request) => {
      const listPath = join(folder, "sessions.json");
      rmSync(listPath, { force: true });
      mkdirSync(listPath);
      return FakeEngine.answer(request, "ok");
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    const failure = await manager.sendWithResult(sessionId, "Plan my day.", "schedule");
    expect(failure).not.toBeNull();
    expect(events.filter((event) => event.kind === "turn_failed")).toHaveLength(1);
    expect(events.some((event) => event.kind === "turn_finished")).toBe(false);
    expect(engine.requests).toHaveLength(1);
  });

  test("an error after a turn is logged, and a message that waits still gets its turn", async () => {
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const engine = new FakeEngine(async function* (request, turnNumber) {
      if (turnNumber === 1) await released;
      yield* FakeEngine.answer(request, "done");
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    afterTurnError = new Error("The vault save broke.");
    const first = manager.send(sessionId, "one");
    await waitUntil(() => engine.requests.length === 1);
    const second = manager.send(sessionId, "two");
    release();
    await Promise.all([first, second]);
    await waitUntil(() => !manager.isActive(sessionId));
    expect(engine.requests.map((request) => request.prompt)).toEqual(["one", "two"]);
    expect(manager.get(sessionId).turns).toHaveLength(2);
    expect(logged.join("\n")).toContain("The vault save broke.");
  });

  test("a listener that throws breaks no turn: each message still gets its turn", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    let thrown = false;
    manager.subscribe((event) => {
      if (thrown || event.kind !== "message_received") return;
      thrown = true;
      // A message that comes while the chat is busy, just before the throw.
      void manager.send(sessionId, "two");
      throw new Error("A front end broke.");
    });
    const later: string[] = [];
    manager.subscribe((event) => later.push(event.kind));
    await manager.send(sessionId, "one");
    await waitUntil(() => !manager.isActive(sessionId));
    expect(engine.requests.map((request) => request.prompt)).toEqual(["one", "two"]);
    expect(logged.join("\n")).toContain("A front end broke.");
    // A listener after the broken one still hears each event.
    expect(later.filter((kind) => kind === "message_received" || kind === "turn_finished")).toEqual([
      "message_received",
      "turn_finished",
      "message_received",
      "turn_finished",
    ]);
  });

  test("a listener that always throws is logged once, and once again after it worked in between", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    let broken = true;
    manager.subscribe(() => {
      if (broken) throw new Error("A front end broke.");
    });
    await manager.send(sessionId, "one");
    const failures = (): number => logged.filter((line) => line.includes("A front end broke.")).length;
    expect(failures()).toBe(1);
    broken = false;
    await manager.send(sessionId, "two");
    broken = true;
    await manager.send(sessionId, "three");
    expect(failures()).toBe(2);
  });

  test("a stopped turn gets no follow-up from the mode", async () => {
    followUps = ["continue the skill run"];
    const engine = new FakeEngine(async function* (request) {
      await new Promise<void>((resolve) => {
        request.signal.addEventListener("abort", () => {
          resolve();
        });
      });
      yield { kind: "turn_failed", reason: "The turn was stopped." };
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "start the skill");
    await waitUntil(() => manager.isTurnRunning(sessionId) && engine.requests.length === 1);
    manager.stop(sessionId);
    await turn;
    expect(engine.requests.map((request) => request.prompt)).toEqual(["start the skill"]);
    expect(manager.isActive(sessionId)).toBe(false);
  });

  test("the idle listener hears once, after the follow-ups, and hears whether the person stopped a turn", async () => {
    followUps = ["continue the skill run", null];
    const manager = createManager(new FakeEngine());
    const idle: [string, boolean, number][] = [];
    manager.onIdle((sessionId, { stopped }) => {
      idle.push([sessionId, stopped, engineTurns(events)]);
    });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "start the skill");
    expect(idle).toEqual([[sessionId, false, 2]]);

    const slow = createManager(
      new FakeEngine((request, turnNumber) =>
        turnNumber === 1 || turnNumber === 3
          ? (async function* () {
              yield { kind: "text", text: "Working", messageId: "m1" } as const;
              await Bun.sleep(2_000);
            })()
          : FakeEngine.answer(request, "done"),
      ),
    );
    const stopped: boolean[] = [];
    slow.onIdle((_, state) => stopped.push(state.stopped));
    // The second manager makes the same session ids, so the old events must not count.
    events.length = 0;
    const slowId = newAssistantSession(slow);
    const turn = slow.send(slowId, "go");
    await waitUntil(() => events.some((event) => event.sessionId === slowId && event.kind === "text"));
    slow.stop(slowId);
    await turn;
    await slow.send(slowId, "again");
    expect(stopped).toEqual([true, false]);

    // A message that waits while the person stops the turn is new work: its answer is no stop.
    events.length = 0;
    const long = slow.send(slowId, "a long task");
    await waitUntil(() => events.some((event) => event.kind === "text"));
    const queued = slow.send(slowId, "the next task");
    slow.stop(slowId);
    await Promise.all([long, queued]);
    expect(stopped).toEqual([true, false, false]);
  });
});

function engineTurns(seen: readonly SessionEvent[]): number {
  return seen.filter((event) => event.kind === "turn_finished" || event.kind === "turn_failed").length;
}

describe("persistence and redaction", () => {
  test("a second manager on the same store sees the sessions", async () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "keep me");
    const reloaded = createManager(new FakeEngine());
    expect(reloaded.get(sessionId).turns[0]?.userText).toBe("keep me");
    expect(reloaded.list().map((session) => session.id)).toEqual([sessionId]);
  });

  test("a secret in an event is redacted before any front end sees it (lesson 95)", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-telegram-token-value");
    const manager = createManager(
      new FakeEngine((request) => FakeEngine.answer(request, "token: the-telegram-token-value")),
      { redactor },
    );
    await manager.send(newAssistantSession(manager), "show it");
    expect(events.find((event) => event.kind === "text")).toMatchObject({ kind: "text", text: "token: [redacted]" });
  });
});

describe("stops, failures and lost histories (security and lesson review)", () => {
  function waitForAbort(request: { signal: AbortSignal }): Promise<void> {
    return new Promise((resolve) => {
      request.signal.addEventListener("abort", () => {
        resolve();
      });
    });
  }

  test("stop aborts the running turn, and the failure stays in the history with its reason", async () => {
    const engine = new FakeEngine(async function* (request) {
      await waitForAbort(request);
      yield { kind: "turn_failed", reason: "The turn was stopped." };
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    expect(manager.stop(sessionId)).toBe(false);
    const turn = manager.send(sessionId, "long work");
    for (let attempt = 0; attempt < 200 && !manager.stop(sessionId); attempt += 1) await Bun.sleep(5);
    await turn;
    expect(manager.get(sessionId).turns).toMatchObject([
      { userText: "long work", failure: "The turn was stopped.", lastMessageId: null },
    ]);
  });

  test("a turn that runs past the timeout is stopped", async () => {
    const engine = new FakeEngine(async function* (request) {
      await waitForAbort(request);
      yield { kind: "turn_failed", reason: "aborted" };
    });
    const manager = createManager(engine, { turnTimeoutMs: 20 });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "hang");
    expect(manager.isBusy(sessionId)).toBe(false);
  });

  test("failed first turn, then a second message: the second continues the engine session that the first created", async () => {
    const engine = new FakeEngine((request, turnNumber) =>
      turnNumber === 1
        ? [
            { kind: "text", text: "Starting.", messageId: "m1" },
            { kind: "turn_failed", reason: "The turn was stopped." },
          ]
        : FakeEngine.answer(request, "ok"),
    );
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    await manager.send(sessionId, "two");
    expect(engine.requests[0]?.history.kind).toBe("new");
    expect(engine.requests[1]?.history).toEqual({
      kind: "continue",
      engineSessionId: manager.get(sessionId).engineSessionId,
    });
  });

  test("after a failed first turn that never created the engine session, the engine's lost-history retry stays silent", async () => {
    const engine = new FakeEngine((request, turnNumber) =>
      turnNumber === 1
        ? [{ kind: "turn_failed", reason: "offline" }]
        : [{ kind: "history_lost" }, ...FakeEngine.answer(request, "ok")],
    );
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    await manager.send(sessionId, "two");
    expect(engine.requests[1]?.history.kind).toBe("continue");
    expect(events.some((event) => event.kind === "history_lost")).toBe(false);
    expect(manager.get(sessionId)).toMatchObject({ historyLost: false });
  });

  test("a turn keeps its notices and a lost history as notes, never in its answer (issue 157)", async () => {
    const engine = new FakeEngine((request) => [
      { kind: "notice", text: 'Eva could not start the MCP server "google"' },
      { kind: "history_lost" },
      { kind: "notice", text: 'Eva could not start the MCP server "google"' },
      ...FakeEngine.answer(request, "No calendar today."),
    ]);
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "What is on today?");
    const turn = manager.get(sessionId).turns[0];
    expect(turn?.notes).toEqual(['Eva could not start the MCP server "google"', historyLostNote]);
    expect(turn?.answerText).toBe("No calendar today.");
    expect(turn?.steps.map((step) => step.text)).toEqual(["No calendar today."]);
  });

  test("a failed turn keeps its notes too, redacted", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value-123");
    const engine = new FakeEngine(() => [
      { kind: "notice", text: "Eva could not start the MCP server: the-secret-value-123" },
      { kind: "turn_failed", reason: "offline" },
    ]);
    const manager = createManager(engine, { redactor });
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    expect(manager.get(sessionId).turns[0]?.notes).toEqual(["Eva could not start the MCP server: [redacted]"]);
  });

  test("a fork whose first turn failed forks again on the next message", async () => {
    const engine = new FakeEngine((request, turnNumber) =>
      turnNumber === 2 ? [{ kind: "turn_failed", reason: "offline" }] : FakeEngine.answer(request, "ok"),
    );
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    const atMessageId = manager.get(sessionId).turns[0]?.lastMessageId ?? "";
    const fork = manager.fork(sessionId, atMessageId);
    await manager.send(fork.id, "two");
    await manager.send(fork.id, "three");
    expect(engine.requests[2]?.history).toMatchObject({ kind: "fork", atMessageId });
  });

  test("a lost history that the retry could not replace starts a new engine session next time (lesson 46)", async () => {
    const engine = new FakeEngine((request, turnNumber) => {
      if (turnNumber === 2) return [{ kind: "history_lost" }, { kind: "turn_failed", reason: "still failing" }];
      return FakeEngine.answer(request, `answer ${String(turnNumber)}`);
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "one");
    const firstEngineId = manager.get(sessionId).engineSessionId;
    await manager.send(sessionId, "two");
    expect(manager.get(sessionId)).toMatchObject({ historyLost: true });
    await manager.send(sessionId, "three");
    const third = engine.requests[2]?.history;
    expect(third?.kind).toBe("new");
    expect(third).not.toEqual({ kind: "new", engineSessionId: firstEngineId });
    expect(manager.get(sessionId).historyLost).toBe(false);
  });

  test("the model cannot change while a turn runs, so the turn keeps its model (#545)", async () => {
    let release = (): void => undefined;
    const engine = new FakeEngine(async function* (request) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      yield* FakeEngine.answer(request, "ok");
    });
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    const turn = manager.send(sessionId, "hi");
    for (let attempt = 0; attempt < 200 && engine.requests.length === 0; attempt += 1) await Bun.sleep(5);
    expect(() => manager.setModel(sessionId, "opus")).toThrow("while a turn runs");
    release();
    await turn;
  });

  test("a secret in a message or an answer is redacted in the saved history too (lesson 95)", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value-123");
    const manager = createManager(
      new FakeEngine((request) => FakeEngine.answer(request, "it is the-secret-value-123")),
      { redactor },
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "remember the-secret-value-123");
    expect(manager.get(sessionId).turns[0]).toMatchObject({
      userText: "remember [redacted]",
      answerText: "it is [redacted]",
    });
  });

  test("a secret in a step is redacted before the step is cut (lesson 95)", async () => {
    const secret = "the-secret-value-123";
    const redactor = new Redactor();
    redactor.addSecret(secret);
    // The secret crosses the 200-character cut, so a cut before the redaction would keep half of it.
    const summary = `${"a".repeat(190)}${secret}`;
    const manager = createManager(
      new FakeEngine((request) => [
        { kind: "tool_started", toolUseId: "t1", name: "Bash", category: "command", summary },
        { kind: "task_changed", taskId: "k1", description: `look for ${secret}`, state: "running" },
        ...FakeEngine.answer(request, "ok"),
      ]),
      { redactor },
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "go");
    const stored = JSON.stringify(manager.get(sessionId).turns[0]?.steps);
    expect(stored).not.toContain("the-secret");
    expect(stored).toContain("look for [redacted]");
  });
});

describe("streamed text", () => {
  test("sends the pieces of a block redacted and held back, and keeps only the final text", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value");
    const manager = createManager(
      new FakeEngine((request) => [
        { kind: "text_delta", text: "Your key is the-sec" },
        { kind: "text_delta", text: "ret-value and more " },
        { kind: "text_delta", text: "words to come " },
        ...FakeEngine.answer(request, "Your key is the-secret-value and more words to come."),
      ]),
      { redactor },
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "go");
    const pieces = events.filter((event) => event.kind === "text_delta").map((event) => event.text);
    // The stream holds back one character less than the longest secret.
    expect(pieces.join("")).toBe("Your key is [redacted] and ");
    const turn = manager.get(sessionId).turns[0];
    expect(turn?.answerText).toBe("Your key is [redacted] and more words to come.");
    expect(turn?.steps.map((step) => step.kind)).toEqual(["message"]);
  });

  test("a new block after a final text starts from nothing", async () => {
    const manager = createManager(
      new FakeEngine((request) => [
        { kind: "text_delta", text: "First block " },
        { kind: "text", text: "First block.", messageId: "m1" },
        { kind: "text_delta", text: "Second block " },
        ...FakeEngine.answer(request, "Second block."),
      ]),
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "go");
    expect(events.filter((event) => event.kind === "text_delta").map((event) => event.text)).toEqual([
      "First block ",
      "Second block ",
    ]);
  });
});

describe("a block that starts again", () => {
  test("drops the pieces before it and marks its first sent piece", async () => {
    const manager = createManager(
      new FakeEngine((request) => [
        { kind: "text_delta", text: "Hello w", startsBlock: true },
        // The model call failed and runs again: its block starts with a word still held back.
        { kind: "text_delta", text: "Hel", startsBlock: true },
        { kind: "text_delta", text: "lo world " },
        ...FakeEngine.answer(request, "Hello world."),
      ]),
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "go");
    expect(
      events.filter((event) => event.kind === "text_delta").map(({ text, startsBlock }) => ({ text, startsBlock })),
    ).toEqual([
      { text: "Hello ", startsBlock: true },
      { text: "Hello world ", startsBlock: true },
    ]);
  });
});

describe("a final text during the next block", () => {
  test("a final text that comes during the next block never splits a secret in that block", async () => {
    const token = `ghp_${"a".repeat(36)}`;
    const manager = createManager(
      new FakeEngine((request) => [
        { kind: "text_delta", text: "First. ", startsBlock: true },
        { kind: "text_delta", text: `Then ${token.slice(0, 20)}`, startsBlock: true },
        { kind: "text", text: "First.", messageId: "m1" },
        { kind: "text_delta", text: `${token.slice(20)} and more words to come here ` },
        ...FakeEngine.answer(request, `Then ${token} and more words to come here.`),
      ]),
    );
    const sessionId = newAssistantSession(manager);
    await manager.send(sessionId, "go");
    const sent = events.filter((event) => event.kind === "text_delta").map((event) => event.text);
    expect(sent.join("")).not.toContain("aaaa");
  });
});

describe("one turn per clone (issue 356)", () => {
  function newProjectSession(manager: SessionManager, folder: string): string {
    return manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: folder,
      source: "cli",
      projectId: "2025-03-02-1015-example-app",
      clone: "example-app-0",
    }).id;
  }

  /** An engine whose "long" turns wait for `release`, and that counts the most turns that ran at once. */
  function heldEngine(): { engine: FakeEngine; release: () => void; mostAtOnce: () => number } {
    let open: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (open = resolve));
    let running = 0;
    let most = 0;
    const engine = new FakeEngine(async function* (request, turnNumber) {
      running += 1;
      most = Math.max(most, running);
      try {
        if (request.prompt === "long") await held;
        if (request.prompt === "fail") throw new Error("The engine broke.");
        // A short pause, so a second turn that runs at the same time shows in the count.
        await Bun.sleep(5);
        yield* FakeEngine.answer(request, `answer ${String(turnNumber)}`);
      } finally {
        running -= 1;
      }
    });
    return { engine, release: () => open(), mostAtOnce: () => most };
  }

  test("a turn waits while another chat runs a turn in the same clone, says why, and then starts", async () => {
    const { engine, release } = heldEngine();
    const manager = createManager(engine);
    const first = newProjectSession(manager, "/clones/example-app-0");
    const second = newProjectSession(manager, "/clones/example-app-0");
    const running = manager.send(first, "long");
    await waitUntil(() => engine.requests.length === 1);
    const waiting = manager.send(second, "short");
    await waitUntil(() => events.some((event) => event.sessionId === second && event.kind === "notice"));
    expect(engine.requests.map((request) => request.prompt)).toEqual(["long"]);
    expect(manager.isTurnRunning(second)).toBe(true);
    release();
    await Promise.all([running, waiting]);
    expect(engine.requests.map((request) => request.prompt)).toEqual(["long", "short"]);
    expect(manager.get(second).turns[0]?.failure).toBeNull();
    // The wait is over once the turn starts, so the turn does not keep the notice.
    expect(manager.get(second).turns[0]?.notes).toEqual([]);
  });

  test("two chats of one project folder run one turn at a time, and the notice names the project (#703, #768)", async () => {
    const { engine, release } = heldEngine();
    const manager = createManager(engine);
    const specialistChat = (): string =>
      manager.createSession({
        mode: "project",
        engine: "claude-code",
        model: "opus",
        startFolder: "/vault/Projects/2025-03-02-1015-coach",
        source: "web",
        projectId: "2025-03-02-1015-coach",
      }).id;
    const first = specialistChat();
    const second = specialistChat();
    const running = manager.send(first, "long");
    await waitUntil(() => engine.requests.length === 1);
    const waiting = manager.send(second, "short");
    await waitUntil(() => events.some((event) => event.sessionId === second && event.kind === "notice"));
    const notice = events.find((event) => event.sessionId === second && event.kind === "notice");
    expect(notice).toMatchObject({
      text: "Another chat of this project runs a turn. This turn starts when that turn ends.",
    });
    release();
    await Promise.all([running, waiting]);
    expect(engine.requests.map((request) => request.prompt)).toEqual(["long", "short"]);
  });

  test("a wait never blocks another clone or an Assistant chat", async () => {
    const { engine, release } = heldEngine();
    const manager = createManager(engine);
    const running = manager.send(newProjectSession(manager, "/clones/example-app-0"), "long");
    await waitUntil(() => engine.requests.length === 1);
    await manager.send(newProjectSession(manager, "/clones/example-app-1"), "other clone");
    // Every Assistant chat runs at the vault root. Eva's vault sync handles them, so they never wait.
    const assistantRunning = manager.send(newAssistantSession(manager), "long");
    await waitUntil(() => engine.requests.length === 3);
    await manager.send(newAssistantSession(manager), "second assistant");
    release();
    await Promise.all([running, assistantRunning]);
    expect(events.some((event) => event.kind === "notice")).toBe(false);
  });

  test("a stop of the waiting chat ends the wait, and its turn never reaches the engine", async () => {
    const { engine, release } = heldEngine();
    const manager = createManager(engine);
    const first = newProjectSession(manager, "/clones/example-app-0");
    const second = newProjectSession(manager, "/clones/example-app-0");
    const running = manager.send(first, "long");
    await waitUntil(() => engine.requests.length === 1);
    const waiting = manager.send(second, "short");
    await waitUntil(() => events.some((event) => event.sessionId === second && event.kind === "notice"));
    expect(manager.stop(second)).toBe(true);
    await waiting;
    expect(manager.get(second).turns[0]?.failure).toContain("stopped");
    release();
    await running;
    expect(engine.requests.map((request) => request.prompt)).toEqual(["long"]);
  });

  test("a stop sent from the notice event ends the wait at once", async () => {
    const { engine, release } = heldEngine();
    const manager = createManager(engine);
    const first = newProjectSession(manager, "/clones/example-app-0");
    const second = newProjectSession(manager, "/clones/example-app-0");
    manager.subscribe((event) => {
      if (event.sessionId === second && event.kind === "notice") manager.stop(second);
    });
    const running = manager.send(first, "long");
    await waitUntil(() => engine.requests.length === 1);
    await manager.send(second, "short");
    expect(manager.get(second).turns[0]?.failure).toContain("stopped");
    release();
    await running;
  });

  test("several waiting chats run one after the other", async () => {
    const { engine, release, mostAtOnce } = heldEngine();
    const manager = createManager(engine);
    const ids = [0, 1, 2].map(() => newProjectSession(manager, "/clones/example-app-0"));
    const running = manager.send(ids[0] ?? "", "long");
    await waitUntil(() => engine.requests.length === 1);
    const others = [manager.send(ids[1] ?? "", "two"), manager.send(ids[2] ?? "", "three")];
    await waitUntil(() => events.filter((event) => event.kind === "notice").length === 2);
    release();
    await Promise.all([running, ...others]);
    expect(engine.requests.map((request) => request.prompt).sort()).toEqual(["long", "three", "two"]);
    expect(mostAtOnce()).toBe(1);
  });

  test("a turn that fails frees the clone for the waiting turn", async () => {
    const { engine } = heldEngine();
    const manager = createManager(engine);
    const first = newProjectSession(manager, "/clones/example-app-0");
    const second = newProjectSession(manager, "/clones/example-app-0");
    await Promise.all([manager.send(first, "fail"), manager.send(second, "short")]);
    expect(manager.get(first).turns[0]?.failure).toContain("broke");
    expect(manager.get(second).turns[0]?.failure).toBeNull();
  });

  test("a waiting turn gets its whole time-out after the wait", async () => {
    const { engine, release } = heldEngine();
    const manager = createManager(engine, { turnTimeoutMs: 400 });
    const first = newProjectSession(manager, "/clones/example-app-0");
    const second = newProjectSession(manager, "/clones/example-app-0");
    const running = manager.send(first, "long");
    await waitUntil(() => engine.requests.length === 1);
    const waiting = manager.send(second, "short");
    // Longer than the time-out: a timer that started before the wait would stop the waiting turn.
    await Bun.sleep(500);
    release();
    await Promise.all([running, waiting]);
    expect(manager.get(second).turns[0]?.failure).toBeNull();
  });
});

describe("recent activity (issue 356)", () => {
  test("a chat counts as active after its creation, a message and a turn, until the time passes", async () => {
    let clock = new Date("2026-10-14T12:00:00Z");
    let nextId = 0;
    let open: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (open = resolve));
    const engine = new FakeEngine(async function* (request) {
      await held;
      yield* FakeEngine.answer(request, "done");
    });
    const manager = new SessionManager({
      engines: [engine],
      store: new SessionStore(join(folder, "sessions.json"), { now: () => clock }),
      preparers: { assistant: preparer, project: preparer, specialist: preparer },
      now: () => clock,
      newId: () => `id-${String((nextId += 1))}`,
      redactor: new Redactor(),
      gatherMs: 5,
      answerTimeouts: () => ({ permissionMs: 1_000, questionMs: null }),
      turnTimeoutMs: 30_000,
      turnCapMs: 60_000,
    });
    const tenMinutes = 10 * 60_000;
    const sessionId = newAssistantSession(manager);
    expect(manager.hadActivityWithin(sessionId, tenMinutes)).toBe(true);
    clock = new Date("2026-10-14T12:10:01Z");
    expect(manager.hadActivityWithin(sessionId, tenMinutes)).toBe(false);
    const turn = manager.send(sessionId, "hello");
    await waitUntil(() => engine.requests.length === 1);
    // The turn has not ended, so only the message and the turn start explain this.
    clock = new Date("2026-10-14T12:19:00Z");
    expect(manager.hadActivityWithin(sessionId, tenMinutes)).toBe(true);
    clock = new Date("2026-10-14T12:30:00Z");
    open();
    await turn;
    // Only the turn end explains this.
    clock = new Date("2026-10-14T12:39:00Z");
    expect(manager.hadActivityWithin(sessionId, tenMinutes)).toBe(true);
    clock = new Date("2026-10-14T12:40:01Z");
    expect(manager.hadActivityWithin(sessionId, tenMinutes)).toBe(false);
    expect(manager.hadActivityWithin("missing", tenMinutes)).toBe(false);
  });
});

describe("the context of a chat (issue 700)", () => {
  const part = (group: ContextPart["group"], title: string): ContextPart => ({
    group,
    title,
    source: null,
    text: title,
    note: null,
  });

  test("groups the engine's parts and the mode's parts, with the engine's parts first in each group", async () => {
    const inputs: EngineContextInput[] = [];
    const engine = Object.assign(new FakeEngine(), {
      describeContext: (input: EngineContextInput): ContextPart[] => {
        inputs.push(input);
        return [part("skills", "engine skill"), part("prompt", "engine prompt"), part("instructions", "AGENTS.md")];
      },
    });
    const engineInput: EngineContextInput = {
      mode: "assistant",
      startFolder: "/vault",
      projectFolder: null,
      trusted: true,
      pluginFolders: [],
      environment: {},
    };
    const describing: TurnPreparer = {
      ...preparer,
      describe: () =>
        Promise.resolve({ parts: [part("message", "note"), part("prompt", "Eva's prompt")], engine: engineInput }),
    };
    const manager = createManager(engine, { projectPreparer: describing });
    const project = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: "/clone",
      clone: "clone-0",
      source: "cli",
    });
    expect((await manager.context(project.id)).map((found) => found.title)).toEqual([
      "engine prompt",
      "Eva's prompt",
      "AGENTS.md",
      "engine skill",
      "note",
    ]);
    expect(inputs).toEqual([engineInput]);
    // A mode that cannot describe its chats gives no part.
    expect(await manager.context(newAssistantSession(manager))).toEqual([]);
  });

  test("redacts each text and cuts a very long one, since a file outside the vault can hold a token", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value-123");
    const describing: TurnPreparer = {
      ...preparer,
      describe: () =>
        Promise.resolve({
          parts: [
            { ...part("instructions", "CLAUDE.md"), text: "token the-secret-value-123" },
            { ...part("skills", "long"), text: "x".repeat(maxDetailLength + 10) },
            { ...part("prompt", "Claude Code's prompt"), text: null },
          ],
          engine: {
            mode: "assistant",
            startFolder: "/vault",
            projectFolder: null,
            trusted: true,
            pluginFolders: [],
            environment: {},
          },
        }),
    };
    const manager = createManager(new FakeEngine(), { projectPreparer: describing, redactor });
    const project = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: "/clone",
      clone: "clone-0",
      source: "cli",
    });
    const [prompt, instructions, skill] = await manager.context(project.id);
    expect(prompt?.text).toBeNull();
    expect(instructions?.text).not.toContain("the-secret-value-123");
    expect(skill?.text).toEndWith("[Eva cut 10 characters.]");
  });

  test("gives only the mode's parts when the engine lists none of its own", async () => {
    const describing: TurnPreparer = {
      ...preparer,
      describe: () =>
        Promise.resolve({
          parts: [part("prompt", "Eva's prompt")],
          engine: {
            mode: "assistant",
            startFolder: "/vault",
            projectFolder: null,
            trusted: true,
            pluginFolders: [],
            environment: {},
          },
        }),
    };
    const manager = createManager(new FakeEngine(), { projectPreparer: describing });
    const project = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: "/clone",
      clone: "clone-0",
      source: "cli",
    });
    expect((await manager.context(project.id)).map((found) => found.title)).toEqual(["Eva's prompt"]);
  });
});

describe("a note of the mode after a turn", () => {
  test("joins the turn that ended, redacted, and goes out as a notice", async () => {
    const noting: TurnPreparer = {
      ...preparer,
      afterTurn: (_session, outcome) => {
        outcome.addNote("A file does not fit: ghp_abcdefghijklmnopqrstuvwxyz0123456789.");
        return Promise.resolve(null);
      },
    };
    const redactor = new Redactor();
    redactor.addSecret("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    const manager = createManager(new FakeEngine(), { projectPreparer: noting, specialistPreparer: noting, redactor });
    const sessionId = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: folder,
      source: "cli",
    }).id;
    await manager.send(sessionId, "Hello there");
    const notes = manager.get(sessionId).turns.at(-1)?.notes ?? [];
    expect(notes).toHaveLength(1);
    expect(notes[0]).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    const notice = events.find((event) => event.kind === "notice");
    expect(notice?.kind === "notice" ? notice.text : "").toBe(notes[0] ?? "no note");
  });
});
