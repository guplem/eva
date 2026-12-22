import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";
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
