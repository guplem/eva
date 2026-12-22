import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";
import { historyLostNote } from "../../../../src/shared/turn-steps.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import {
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
