import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import { SessionStore } from "../../../../src/core/sessions/session-store.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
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
