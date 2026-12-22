import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import type { ChatDefaults } from "../../../../src/core/sessions/session-creation.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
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

describe("models (lesson 41)", () => {
  test("a chat's model goes to each turn, and changes between turns (#545)", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    expect(manager.setModel(sessionId, "haiku").modelAlias).toBe("haiku");
    await manager.send(sessionId, "one");
    expect(manager.setModel(sessionId, "opus").modelAlias).toBe("opus");
    await manager.send(sessionId, "two");
    expect(engine.requests.map((request) => request.model)).toEqual(["haiku", "opus"]);
    // Each turn keeps the model it ran with, so a front end never names the old model as the new one.
    expect(manager.get(sessionId).turns.map((turn) => turn.modelAlias)).toEqual(["haiku", "opus"]);
    // The second turn continues the same engine session: only the model changed.
    expect(engine.requests[1]?.history.kind).not.toBe("new");
    // The engine learns the tier of the turn before, so it can say when it cannot change the model (#552).
    expect(engine.requests.map((request) => request.previousModel)).toEqual([undefined, "haiku"]);
  });

  test("a chat's effort goes to each turn, and changes between turns (#419)", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = newAssistantSession(manager);
    expect(manager.setEffort(sessionId, "low").effort).toBe("low");
    await manager.send(sessionId, "one");
    expect(manager.setEffort(sessionId, "max").effort).toBe("max");
    await manager.send(sessionId, "two");
    expect(engine.requests.map((request) => request.effort)).toEqual(["low", "max"]);
  });

  test("a new chat with no model or effort takes them from the settings, read at each new chat (#550)", () => {
    let defaults: ChatDefaults = { model: "sonnet", effort: "high" };
    const manager = createManager(new FakeEngine(), { chatDefaults: () => defaults });
    const input = { mode: "assistant", engine: "claude-code", startFolder: "/vault", source: "web" } as const;
    expect(manager.createSession(input)).toMatchObject({ modelAlias: "sonnet", effort: "high" });
    defaults = { model: "haiku", effort: "low" };
    expect(manager.createSession(input)).toMatchObject({ modelAlias: "haiku", effort: "low" });
    expect(manager.createSession({ ...input, model: "opus", effort: "max" })).toMatchObject({
      modelAlias: "opus",
      effort: "max",
    });
  });

  test("a new chat takes the defaults of its mode (#1261)", () => {
    const manager = createManager(new FakeEngine(), {
      chatDefaults: (mode) =>
        mode === "project" ? { model: "opus", effort: "high" } : { model: "sonnet", effort: "low" },
    });
    const input = { engine: "claude-code", startFolder: "/vault", source: "web" } as const;
    expect(manager.createSession({ ...input, mode: "assistant" })).toMatchObject({
      modelAlias: "sonnet",
      effort: "low",
    });
    expect(manager.createSession({ ...input, mode: "project", startFolder: "/clone" })).toMatchObject({
      modelAlias: "opus",
      effort: "high",
    });
  });

  test("Claude Code's Fast model gets no effort level, and the chat keeps its choice (#550)", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = manager.createSession({
      mode: "assistant",
      engine: "claude-code",
      model: "haiku",
      effort: "high",
      startFolder: "/vault",
      source: "web",
    }).id;
    await manager.send(sessionId, "hi");
    expect(engine.requests[0]?.effort).toBeNull();
    expect(manager.get(sessionId).effort).toBe("high");
  });

  test("a chat's engine is chosen before its first message, and fixed after it", async () => {
    const engine = new FakeEngine();
    const manager = createManager(engine);
    const sessionId = manager.createSession({
      mode: "assistant",
      engine: "pi",
      model: "opus",
      startFolder: "/vault",
      source: "web",
    }).id;
    expect(manager.setEngine(sessionId, "claude-code").engine).toBe("claude-code");
    await manager.send(sessionId, "hi");
    expect(engine.requests).toHaveLength(1);
    expect(() => manager.setEngine(sessionId, "claude-code")).toThrow("before its first message");
  });

  test("the engine of a chat must be on this machine", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    const error: unknown = (() => {
      try {
        manager.setEngine(sessionId, "pi");
        return undefined;
      } catch (caught) {
        return caught;
      }
    })();
    expect(isEvaError(error, "engine_failed")).toBe(true);
    expect(manager.get(sessionId).engine).toBe("claude-code");
  });

  test("a fork keeps the engine of its chat, because it continues the chat's engine session", async () => {
    const manager = createManager(new FakeEngine());
    const parentId = newAssistantSession(manager);
    await manager.send(parentId, "hi");
    const fork = manager.fork(parentId, manager.get(parentId).turns[0]?.lastMessageId ?? "");
    expect(() => manager.setEngine(fork.id, "claude-code")).toThrow("A fork keeps");
  });
});

describe("the model of a chat (#1260)", () => {
  test("a new model or effort tells every front end, and a choice that changes nothing tells none", () => {
    const manager = createManager(new FakeEngine());
    const sessionId = newAssistantSession(manager);
    const { modelAlias, effort } = manager.get(sessionId);
    manager.setModel(sessionId, modelAlias);
    manager.setEffort(sessionId, effort);
    expect(events).toEqual([]);
    manager.setModel(sessionId, "haiku");
    manager.setEffort(sessionId, "high");
    expect(events).toMatchObject([
      { kind: "session_model_changed", sessionId },
      { kind: "session_model_changed", sessionId },
    ]);
  });
});

describe("a chat that continues another chat from a summary (#522)", () => {
  test("it links the old chat, keeps a redacted draft, takes a title from the old chat, and survives a restart", () => {
    const redactor = new Redactor();
    redactor.addSecret("the-telegram-token-value");
    const manager = createManager(new FakeEngine(), { redactor });
    const oldId = newAssistantSession(manager);
    manager.rename(oldId, "Trip plans");
    const newId = newAssistantSession(manager);
    const linked = manager.continueFrom(newId, oldId, "Goal: book a flight. Key the-telegram-token-value");
    expect(linked).toMatchObject({
      continuedFrom: oldId,
      firstMessageDraft: "Goal: book a flight. Key [redacted]",
      title: "Trip plans (continued)",
    });
    expect(createManager(new FakeEngine()).get(newId)).toMatchObject({ continuedFrom: oldId });
  });

  test("an empty summary gives no draft, and a long title is cut", () => {
    const manager = createManager(new FakeEngine());
    const oldId = newAssistantSession(manager);
    manager.rename(oldId, "x".repeat(60));
    const newId = newAssistantSession(manager);
    const linked = manager.continueFrom(newId, oldId, null);
    expect(linked.firstMessageDraft).toBeNull();
    expect(linked.title).toBe(`${"x".repeat(59)}…`);
  });

  test("the turns of a fork start with its parent's turns up to the fork point", async () => {
    const manager = createManager(new FakeEngine());
    const rootId = newAssistantSession(manager);
    await manager.send(rootId, "one");
    await manager.send(rootId, "two");
    const fork = manager.fork(rootId, manager.get(rootId).turns[0]?.lastMessageId ?? "");
    await manager.send(fork.id, "other two");
    expect(manager.branchTurns(fork.id).map((turn) => turn.userText)).toEqual(["one", "other two"]);
    expect(manager.branchTurns(rootId).map((turn) => turn.userText)).toEqual(["one", "two"]);
    // A retry of the first turn starts with none of its parent's turns.
    const retried = await manager.retry(rootId, 0);
    await waitUntil(() => manager.get(retried.id).turns.length === 1 && !manager.isBusy(retried.id));
    expect(manager.branchTurns(retried.id).map((turn) => turn.userText)).toEqual(["one"]);
  });

  test("a chat with turns cannot continue another chat", async () => {
    const manager = createManager(new FakeEngine());
    const oldId = newAssistantSession(manager);
    const newId = newAssistantSession(manager);
    await manager.send(newId, "Hello");
    let caught: unknown;
    try {
      manager.continueFrom(newId, oldId, "summary");
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "session_busy")).toBe(true);
  });
});
