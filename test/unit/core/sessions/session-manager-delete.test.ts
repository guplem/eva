import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import type { TurnPreparer } from "../../../../src/core/sessions/turn-preparer.ts";
import { type SessionRecord } from "../../../../src/core/sessions/session-store.ts";
import { StepDetailsStore } from "../../../../src/core/sessions/step-details-store.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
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
    const remindAt = "2999-01-01T09:00:00.000Z";
    manager.setArchived(root.id, true, remindAt);
    events = [];

    expect(manager.deleteBranch(root.id)).toEqual({ deleted: [root.id], heirId: first.id });
    const heir = manager.get(first.id);
    expect(heir).toMatchObject({ parentId: null, forkAtMessageId: null, title: "Trip plans", archived: true });
    // Without the time, the chat would stay in the archive for good (#1521).
    expect(heir.remindAt).toBe(remindAt);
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

  test("a delete that leaves only archived branches archives the whole chat (#1589)", async () => {
    const manager = createManager(new FakeEngine());
    const { root, first, second } = await chatWithForks(manager);
    const remindAt = "2999-01-01T09:00:00.000Z";
    manager.setBranchArchived(first.id, true);
    manager.setBranchArchived(root.id, true, remindAt);
    // Only the second fork is in the list.
    manager.deleteBranch(second.id);
    // The chat goes to the archive on one branch, which keeps its reminder.
    expect(manager.get(root.id)).toMatchObject({
      archived: true,
      remindAt,
      branchArchived: false,
      branchRemindAt: null,
    });
    expect(manager.get(first.id).branchArchived).toBe(true);
  });

  test("a delete in an archived chat keeps the reminder of the branch that stays (#1589)", async () => {
    const manager = createManager(new FakeEngine());
    const root = newAssistantSession(manager);
    await manager.send(root, "one");
    const fork = manager.fork(root, manager.get(root).turns[0]!.lastMessageId!);
    const remindAt = "2999-01-01T09:00:00.000Z";
    manager.setBranchArchived(root, true, remindAt);
    manager.setArchived(root, true);
    manager.deleteBranch(fork.id);
    expect(manager.get(root)).toMatchObject({ archived: true, remindAt, branchArchived: false });
  });

  test("the main line in the list goes, and its archived heir takes the chat to the archive (#1589)", async () => {
    const manager = createManager(new FakeEngine());
    const { root, first, second } = await chatWithForks(manager);
    manager.setBranchArchived(first.id, true);
    manager.setBranchArchived(second.id, true);
    manager.deleteBranch(root.id);
    expect(manager.get(first.id)).toMatchObject({ parentId: null, archived: true, branchArchived: false });
    expect(manager.get(second.id).branchArchived).toBe(true);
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
