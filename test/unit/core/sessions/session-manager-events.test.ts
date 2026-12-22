import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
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
