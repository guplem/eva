import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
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

function engineTurns(seen: readonly SessionEvent[]): number {
  return seen.filter((event) => event.kind === "turn_finished" || event.kind === "turn_failed").length;
}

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
