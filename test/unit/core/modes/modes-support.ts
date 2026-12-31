import { afterEach, beforeEach } from "bun:test";
import type { WallRoots } from "../../../../src/shared/engine-port.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { moveAssistantPersonality } from "../../../../src/core/migrations/assistant-rules-move.ts";
import { vaultMigrationRecordPath } from "../../../../src/core/migrations/migration-runner.ts";
import type { TurnOutcome } from "../../../../src/core/sessions/turn-preparer.ts";
import type { SessionRecord } from "../../../../src/core/sessions/session-store.ts";
import type { VaultSyncState } from "../../../../src/core/vault/vault-sync-state.ts";
import { createGitSandbox, type GitSandbox, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";

const okState: VaultSyncState = {
  status: "ok",
  lastCommitAt: null,
  lastPushAt: null,
  lastError: null,
  withheldFiles: [],
};

export class FakeSync {
  readonly calls: string[] = [];
  pull(): Promise<VaultSyncState> {
    this.calls.push("pull");
    return Promise.resolve(okState);
  }
  save(): Promise<VaultSyncState> {
    this.calls.push("save");
    return Promise.resolve(okState);
  }
  snapshot(ref: string): Promise<void> {
    this.calls.push(`snapshot ${ref}`);
    return Promise.resolve();
  }
  /** The files that the next turn changed, or null for a missing snapshot. */
  changed: readonly string[] | null = null;
  readonly asked: string[] = [];
  changedFiles(before: string, after: string): Promise<readonly string[] | null> {
    this.asked.push(`${before} ${after}`);
    return Promise.resolve(this.changed);
  }
}

export function session(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: "s1",
    engineSessionId: "engine-1",
    engine: "claude-code",
    mode: "assistant",
    modelAlias: "opus",
    effort: "medium",
    startFolder: vault,
    projectId: null,
    clone: null,
    parentId: null,
    forkAtMessageId: null,
    forkFromEngineSessionId: null,
    title: "t",
    createdAt: "2026-10-14T12:00:00.000Z",
    lastTurnAt: null,
    source: "cli",
    telegramTopicId: null,
    historyLost: false,
    seenTurns: 0,
    archived: false,
    remindAt: null,
    branchArchived: false,
    branchRemindAt: null,
    remindedAt: null,
    closed: false,
    continuedFrom: null,
    firstMessageDraft: null,
    pendingRestore: null,
    forkedFrom: null,
    reportsTo: null,
    forkName: null,
    pinnedPage: null,
    titleByHand: false,
    forkNameByHand: false,
    autoNames: [],
    turns: [],
    ...overrides,
  };
}

export const finishedTurn: TurnOutcome = { finished: true, addNote: () => undefined };

/** No closed folder: these tests are about the other parts of a turn. */
export const noWall = (): WallRoots => ({ closed: [], readable: [], socketFilter: true });

export let sandbox: GitSandbox;
export let vault: string;

/** Gives each test a fresh vault clone in a git sandbox. */
export function useModesVault(): void {
  beforeEach(() => {
    sandbox = createGitSandbox();
    vault = sandbox.clone("vault");
    mkdirSync(join(vault, ".eva", ".claude-plugin"), { recursive: true });
    mkdirSync(join(vault, ".eva", "skills", "mine"), { recursive: true });
    writeFileSync(join(vault, ".eva", "skills", "mine", "SKILL.md"), "---\nname: mine\n---\n");
    writeFileSync(join(vault, ".eva", "assistant.md"), "# You are Eva\n");
    writeFileSync(
      vaultMigrationRecordPath(vault),
      JSON.stringify({ applied: [{ id: moveAssistantPersonality.id, at: "", version: "" }] }),
    );
  }, gitHookTimeoutMs);
  afterEach(() => {
    sandbox.dispose();
  }, gitHookTimeoutMs);
}
