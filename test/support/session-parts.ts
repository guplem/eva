/**
 * The parts of the session manager on one store, for the unit tests of the parts. The
 * wiring is the one of `SessionManager`, but each part is in reach. The store writes in a temporary folder.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatPromptStore, type ChatPrompt } from "../../src/core/sessions/chat-prompt-store.ts";
import { MessageQueue } from "../../src/core/sessions/message-queue.ts";
import { RunningTurns } from "../../src/core/sessions/running-turns.ts";
import { SessionApprovals } from "../../src/core/sessions/session-approvals.ts";
import { SessionChanges } from "../../src/core/sessions/session-changes.ts";
import { SessionCreation } from "../../src/core/sessions/session-creation.ts";
import { SessionDeletion } from "../../src/core/sessions/session-deletion.ts";
import { SessionEvents } from "../../src/core/sessions/session-events.ts";
import type { SessionManagerOptions } from "../../src/core/sessions/session-manager.ts";
import { SessionNames } from "../../src/core/sessions/session-names.ts";
import { SessionRuntimes } from "../../src/core/sessions/session-runtimes.ts";
import { sessionSchema, SessionStore, type SessionRecord } from "../../src/core/sessions/session-store.ts";
import { SessionTree } from "../../src/core/sessions/session-tree.ts";
import { StepDetailsStore } from "../../src/core/sessions/step-details-store.ts";
import type { PreparedTurn, TurnPreparer } from "../../src/core/sessions/turn-preparer.ts";
import { TurnRecords } from "../../src/core/sessions/turn-records.ts";
import { TurnRunner } from "../../src/core/sessions/turn-runner.ts";
import { TurnSnapshots } from "../../src/core/sessions/turn-snapshots.ts";
import { TurnWaits } from "../../src/core/sessions/turn-waits.ts";
import type { SessionEvent } from "../../src/shared/events.ts";
import { Redactor } from "../../src/shared/redaction.ts";
import { FakeEngine } from "./fake-engine.ts";

export const partsNow = new Date("2026-10-14T12:00:00Z");

/** The word that the redactor of the parts hides, and what stays of it. */
export const secret = "sk-ant-secret-value-1234567890";

/** A chat with every field that a stored record needs. A turn needs only what the test reads. */
export function chatRecord(
  id: string,
  fields: Omit<Partial<SessionRecord>, "turns"> & { readonly turns?: readonly object[] } = {},
): SessionRecord {
  const { turns = [], ...rest } = fields;
  return sessionSchema.parse({
    id,
    engineSessionId: `engine-${id}`,
    engine: "claude-code",
    mode: "assistant",
    modelAlias: "opus",
    startFolder: "/vault",
    projectId: null,
    clone: null,
    parentId: null,
    forkAtMessageId: null,
    forkFromEngineSessionId: null,
    title: "New chat",
    createdAt: partsNow.toISOString(),
    lastTurnAt: null,
    source: "cli",
    telegramTopicId: null,
    ...rest,
    turns: turns.map((turn, index) => ({
      userText: `question ${String(index)}`,
      answerText: `answer ${String(index)}`,
      lastMessageId: `${id}-m${String(index)}`,
      at: partsNow.toISOString(),
      ...turn,
    })),
  });
}

/** The stored prompt of a chat with nothing but the rules. */
export function chatPrompt(rules: string): ChatPrompt {
  return {
    text: rules,
    basePrompt: "",
    rules,
    pinned: { text: null, notShown: 0, complete: true },
    format: null,
    places: "",
    outward: null,
    widgets: null,
    structureLine: null,
    placesLine: null,
  };
}

/** A prepared turn with no prompt, no tools and no wall, and the given fields on top. */
export function plainTurn(session: SessionRecord, fields: Partial<PreparedTurn> = {}): PreparedTurn {
  return {
    startFolder: session.startFolder,
    projectFolder: null,
    appendSystemPrompt: null,
    messagePrefix: null,
    pluginFolders: [],
    mcpServers: {},
    trusted: true,
    harnessMemory: true,
    folderHooks: true,
    fileWall: null,
    environment: {},
    ...fields,
  };
}

export const plainPreparer: TurnPreparer = {
  prepare: (session) => Promise.resolve(plainTurn(session)),
  afterTurn: () => Promise.resolve(null),
};

/** The options of a session manager on a store in `folder`, with a fake engine. */
export function sessionOptions(folder: string, overrides: Partial<SessionManagerOptions> = {}): SessionManagerOptions {
  let nextId = 0;
  const redactor = new Redactor();
  redactor.addSecret(secret);
  return {
    engines: [new FakeEngine()],
    store: new SessionStore(join(folder, "sessions.json"), { now: () => partsNow }),
    stepDetails: new StepDetailsStore(join(folder, "step-details")),
    preparers: { assistant: plainPreparer, project: plainPreparer, specialist: plainPreparer },
    now: () => partsNow,
    newId: () => {
      nextId += 1;
      return `id-${String(nextId)}`;
    },
    redactor,
    gatherMs: 1,
    answerTimeouts: () => ({ permissionMs: null, questionMs: null }),
    turnTimeoutMs: 30_000,
    turnCapMs: 60_000,
    ...overrides,
  };
}

export interface SessionParts {
  readonly events: SessionEvents;
  readonly tree: SessionTree;
  readonly runtimes: SessionRuntimes;
  readonly running: RunningTurns;
  readonly approvals: SessionApprovals;
  readonly names: SessionNames;
  readonly changes: SessionChanges;
  readonly snapshots: TurnSnapshots;
  readonly records: TurnRecords;
  readonly waits: TurnWaits;
  readonly runner: TurnRunner;
  readonly queue: MessageQueue;
  readonly creation: SessionCreation;
  readonly deletion: SessionDeletion;
  readonly store: SessionStore;
  readonly prompts: ChatPromptStore;
  /** Every event so far. */
  readonly sent: SessionEvent[];
  readonly logged: string[];
  readonly kinds: () => string[];
  readonly dispose: () => void;
}

/** The message of a promise that must reject. */
export async function failureOf(work: Promise<unknown>): Promise<string> {
  const failure: unknown = await work.then(
    () => "It did not reject.",
    (error: unknown) => error,
  );
  return failure instanceof Error ? failure.message : String(failure);
}

export function sessionParts(overrides: Partial<SessionManagerOptions> = {}): SessionParts {
  const folder = mkdtempSync(join(tmpdir(), "eva-session-parts-"));
  const logged: string[] = [];
  const sent: SessionEvent[] = [];
  const logger = { log: (level: string, message: string) => logged.push(`${level} ${message}`) };
  const prompts = new ChatPromptStore(join(folder, "chat-prompts"));
  const options = sessionOptions(folder, { logger, chatPrompts: prompts, ...overrides });
  const { store } = options;
  const events = new SessionEvents(options);
  const tree = new SessionTree(options);
  const runtimes = new SessionRuntimes(options);
  const running = new RunningTurns(events);
  const shared = { events, tree, runtimes, running };
  const approvals = new SessionApprovals(options, events, running);
  const names = new SessionNames(options, events, tree);
  const changes = new SessionChanges(options, events, tree, runtimes);
  const snapshots = new TurnSnapshots(options, events, tree);
  const records = new TurnRecords(options, events, tree, running);
  const waits = new TurnWaits(events, runtimes);
  const runner = new TurnRunner(options, { ...shared, approvals, names, snapshots, records, waits });
  const queue = new MessageQueue(options, { ...shared, names, changes, runner });
  const creation = new SessionCreation(options, tree, queue);
  const deletion = new SessionDeletion(options, { ...shared, snapshots, queue });
  events.subscribe((event) => sent.push(event));
  return {
    ...shared,
    approvals,
    names,
    changes,
    snapshots,
    records,
    waits,
    runner,
    queue,
    creation,
    deletion,
    store,
    prompts,
    sent,
    logged,
    kinds: (): string[] => sent.map((event) => event.kind),
    dispose: (): void => rmSync(folder, { recursive: true, force: true }),
  };
}
