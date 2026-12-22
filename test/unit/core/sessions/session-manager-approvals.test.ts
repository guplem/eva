import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import type { TurnPreparer } from "../../../../src/core/sessions/turn-preparer.ts";
import { SessionStore } from "../../../../src/core/sessions/session-store.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";
import { defaultOutwardActionLevels, type OutwardActionLevels } from "../../../../src/shared/outward-actions.ts";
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
