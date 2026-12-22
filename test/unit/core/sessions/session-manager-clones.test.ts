import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import type { TurnPreparer } from "../../../../src/core/sessions/turn-preparer.ts";
import { SessionStore } from "../../../../src/core/sessions/session-store.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
import { EvaError, isEvaError } from "../../../../src/shared/errors.ts";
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
