import { join } from "node:path";
import { SessionManager, type SessionManagerOptions } from "../../../../src/core/sessions/session-manager.ts";
import type { TurnPreparer } from "../../../../src/core/sessions/turn-preparer.ts";
import { SessionStore } from "../../../../src/core/sessions/session-store.ts";
import { StepDetailsStore } from "../../../../src/core/sessions/step-details-store.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";
import type { FakeEngine } from "../../../support/fake-engine.ts";

/** Polls with a deadline, so a regression fails fast instead of holding a turn open. */
export async function waitUntil(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("The condition never came true.");
    await Bun.sleep(5);
  }
}

export function newAssistantSession(manager: SessionManager): string {
  return manager.createSession({
    mode: "assistant",
    engine: "claude-code",
    model: "opus",
    startFolder: "/vault",
    source: "cli",
  }).id;
}

export interface ManagerOverrides {
  permissionTimeoutMs?: number;
  /** Null: no limit, the default of a new instance. */
  questionTimeoutMs?: number | null;
  redactor?: Redactor;
  turnTimeoutMs?: number;
  turnCapMs?: number;
  scheduledAnswerMarginMs?: number;
  chatNaming?: SessionManagerOptions["chatNaming"];
  chatDefaults?: SessionManagerOptions["chatDefaults"];
  outwardActionLevels?: SessionManagerOptions["outwardActionLevels"];
  /** Where the ids start, so a second manager on the same store makes new ones. */
  firstId?: number;
  /** The preparer of Project chats; without one, the same as for Assistant chats. */
  projectPreparer?: TurnPreparer;
  /** The preparer of specialist chats; without one, the same as for Assistant chats. */
  specialistPreparer?: TurnPreparer;
}

/** What a test file keeps for its manager: the folder, the preparer and where events and log lines go. */
export interface ManagerHost {
  folder: string;
  preparer: TurnPreparer;
  onEvent: (event: SessionEvent) => void;
  onLog: (line: string) => void;
}

/** The preparer of every chat; the file decides what the work after a turn gives. */
export function createPreparer(afterTurn: () => Promise<string | null>): TurnPreparer {
  return {
    prepare: (session) =>
      Promise.resolve({
        startFolder: session.startFolder,
        projectFolder: null,
        appendSystemPrompt: session.mode === "assistant" ? "You are Eva." : null,
        messagePrefix: null,
        pluginFolders: [],
        mcpServers: {},
        trusted: true,
        harnessMemory: true,
        folderHooks: true,
        fileWall: null,
        environment: { PATH: "/bin" },
      }),
    afterTurn,
  };
}

export function createSessionManager(
  host: ManagerHost,
  engine: FakeEngine,
  overrides: ManagerOverrides = {},
): SessionManager {
  let nextId = overrides.firstId ?? 0;
  const manager = new SessionManager({
    engines: [engine],
    store: new SessionStore(join(host.folder, "sessions.json"), { now: () => new Date("2026-10-14T12:00:00Z") }),
    preparers: {
      assistant: host.preparer,
      project: overrides.projectPreparer ?? host.preparer,
      specialist: overrides.specialistPreparer ?? host.preparer,
    },
    stepDetails: new StepDetailsStore(join(host.folder, "step-details")),
    now: () => new Date("2026-10-14T12:00:00Z"),
    newId: () => {
      nextId += 1;
      return `id-${String(nextId)}`;
    },
    redactor: overrides.redactor ?? new Redactor(),
    gatherMs: 5,
    answerTimeouts: () => ({
      permissionMs: overrides.permissionTimeoutMs ?? 1_000,
      questionMs: overrides.questionTimeoutMs ?? null,
    }),
    turnTimeoutMs: overrides.turnTimeoutMs ?? 30_000,
    turnCapMs: overrides.turnCapMs ?? 60_000,
    ...(overrides.scheduledAnswerMarginMs === undefined
      ? {}
      : { scheduledAnswerMarginMs: overrides.scheduledAnswerMarginMs }),
    ...(overrides.chatNaming === undefined ? {} : { chatNaming: overrides.chatNaming }),
    ...(overrides.chatDefaults === undefined ? {} : { chatDefaults: overrides.chatDefaults }),
    ...(overrides.outwardActionLevels === undefined ? {} : { outwardActionLevels: overrides.outwardActionLevels }),
    logger: { log: (level, message, details) => host.onLog(`${level} ${message} ${JSON.stringify(details)}`) },
  });
  manager.subscribe(host.onEvent);
  return manager;
}
