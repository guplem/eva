import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import { assertPinnable } from "../../../../src/core/sessions/session-changes.ts";
import type { BranchNameRequest, ChatNaming } from "../../../../src/core/sessions/session-names.ts";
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
