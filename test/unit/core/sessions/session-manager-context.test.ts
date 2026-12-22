import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import { type TurnPreparer } from "../../../../src/core/sessions/session-manager.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
import { maxDetailLength } from "../../../../src/shared/tool-details.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";
import type { ContextPart, EngineContextInput } from "../../../../src/shared/chat-context.ts";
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

describe("the context of a chat (issue 700)", () => {
  const part = (group: ContextPart["group"], title: string): ContextPart => ({
    group,
    title,
    source: null,
    text: title,
    note: null,
  });

  test("groups the engine's parts and the mode's parts, with the engine's parts first in each group", async () => {
    const inputs: EngineContextInput[] = [];
    const engine = Object.assign(new FakeEngine(), {
      describeContext: (input: EngineContextInput): ContextPart[] => {
        inputs.push(input);
        return [part("skills", "engine skill"), part("prompt", "engine prompt"), part("instructions", "AGENTS.md")];
      },
    });
    const engineInput: EngineContextInput = {
      mode: "assistant",
      startFolder: "/vault",
      projectFolder: null,
      trusted: true,
      pluginFolders: [],
      environment: {},
    };
    const describing: TurnPreparer = {
      ...preparer,
      describe: () =>
        Promise.resolve({ parts: [part("message", "note"), part("prompt", "Eva's prompt")], engine: engineInput }),
    };
    const manager = createManager(engine, { projectPreparer: describing });
    const project = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: "/clone",
      clone: "clone-0",
      source: "cli",
    });
    expect((await manager.context(project.id)).map((found) => found.title)).toEqual([
      "engine prompt",
      "Eva's prompt",
      "AGENTS.md",
      "engine skill",
      "note",
    ]);
    expect(inputs).toEqual([engineInput]);
    // A mode that cannot describe its chats gives no part.
    expect(await manager.context(newAssistantSession(manager))).toEqual([]);
  });

  test("redacts each text and cuts a very long one, since a file outside the vault can hold a token", async () => {
    const redactor = new Redactor();
    redactor.addSecret("the-secret-value-123");
    const describing: TurnPreparer = {
      ...preparer,
      describe: () =>
        Promise.resolve({
          parts: [
            { ...part("instructions", "CLAUDE.md"), text: "token the-secret-value-123" },
            { ...part("skills", "long"), text: "x".repeat(maxDetailLength + 10) },
            { ...part("prompt", "Claude Code's prompt"), text: null },
          ],
          engine: {
            mode: "assistant",
            startFolder: "/vault",
            projectFolder: null,
            trusted: true,
            pluginFolders: [],
            environment: {},
          },
        }),
    };
    const manager = createManager(new FakeEngine(), { projectPreparer: describing, redactor });
    const project = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: "/clone",
      clone: "clone-0",
      source: "cli",
    });
    const [prompt, instructions, skill] = await manager.context(project.id);
    expect(prompt?.text).toBeNull();
    expect(instructions?.text).not.toContain("the-secret-value-123");
    expect(skill?.text).toEndWith("[Eva cut 10 characters.]");
  });

  test("gives only the mode's parts when the engine lists none of its own", async () => {
    const describing: TurnPreparer = {
      ...preparer,
      describe: () =>
        Promise.resolve({
          parts: [part("prompt", "Eva's prompt")],
          engine: {
            mode: "assistant",
            startFolder: "/vault",
            projectFolder: null,
            trusted: true,
            pluginFolders: [],
            environment: {},
          },
        }),
    };
    const manager = createManager(new FakeEngine(), { projectPreparer: describing });
    const project = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: "/clone",
      clone: "clone-0",
      source: "cli",
    });
    expect((await manager.context(project.id)).map((found) => found.title)).toEqual(["Eva's prompt"]);
  });
});

describe("a note of the mode after a turn", () => {
  test("joins the turn that ended, redacted, and goes out as a notice", async () => {
    const noting: TurnPreparer = {
      ...preparer,
      afterTurn: (_session, outcome) => {
        outcome.addNote("A file does not fit: ghp_abcdefghijklmnopqrstuvwxyz0123456789.");
        return Promise.resolve(null);
      },
    };
    const redactor = new Redactor();
    redactor.addSecret("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    const manager = createManager(new FakeEngine(), { projectPreparer: noting, specialistPreparer: noting, redactor });
    const sessionId = manager.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: folder,
      source: "cli",
    }).id;
    await manager.send(sessionId, "Hello there");
    const notes = manager.get(sessionId).turns.at(-1)?.notes ?? [];
    expect(notes).toHaveLength(1);
    expect(notes[0]).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    const notice = events.find((event) => event.kind === "notice");
    expect(notice?.kind === "notice" ? notice.text : "").toBe(notes[0] ?? "no note");
  });
});
