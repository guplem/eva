/**
 * Contract tests for the pi adapter on records captured from pi 0.73.1 against a fake model
 * server (test/fixtures/pi/). A live run with a real login is issue #59.
 */
import { defaultOutwardActionLevels } from "../../../../src/shared/outward-actions.ts";
import { afterEach, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PiEngine } from "../../../../src/engines/pi/pi-adapter.ts";
import { type ApprovalAnswer, type TurnRequest } from "../../../../src/shared/engine-port.ts";
import type { EngineEventPayload } from "../../../../src/shared/events.ts";
import type { FakePi } from "../../../support/fake-pi.ts";
import { type PiRecord } from "../../../support/fake-pi.ts";

export function request(overrides: Partial<TurnRequest> = {}): TurnRequest {
  return {
    mode: "assistant",
    history: { kind: "new", engineSessionId: "session-1" },
    startFolder: "/demo-vault",
    projectFolder: null,
    prompt: "Hello",
    model: "opus",
    effort: null,
    appendSystemPrompt: "You are Eva.",
    pluginFolders: ["/demo-vault/.eva"],
    mcpServers: {},
    trusted: true,
    harnessMemory: true,
    folderHooks: true,
    fileWall: null,
    environment: { PATH: "/bin" },
    requestApproval: () => Promise.resolve<ApprovalAnswer>("allow"),
    outwardActionLevels: () => defaultOutwardActionLevels,
    askQuestions: () => Promise.resolve("declined"),
    signal: new AbortController().signal,
    ...overrides,
  };
}

export function engine(fake: FakePi, overrides: Partial<ConstructorParameters<typeof PiEngine>[0]> = {}): PiEngine {
  return new PiEngine({
    command: ["pi"],
    workFolder: join(folder, "pi"),
    models: { opus: null, sonnet: null, haiku: null },
    start: fake.start,
    newSessionId: () => "fork-1",
    now: () => new Date("2026-10-15T08:00:00Z"),
    ...overrides,
  });
}

export async function drain(events: AsyncIterable<EngineEventPayload>): Promise<EngineEventPayload[]> {
  const all: EngineEventPayload[] = [];
  for await (const event of events) all.push(event);
  return all;
}

export function withCommand(records: readonly PiRecord[], from: string, to: string): PiRecord[] {
  return records.map((record) => JSON.parse(JSON.stringify(record).replaceAll(from, to)) as PiRecord);
}

export let folder: string;
export let sessions: string;

/** Gives each test a fresh folder, with the pi session folder inside it. */
export function usePiFolder(): void {
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "eva-pi-"));
    sessions = join(folder, "pi", "sessions");
  });
  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });
}
