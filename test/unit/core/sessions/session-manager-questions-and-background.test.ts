import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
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
