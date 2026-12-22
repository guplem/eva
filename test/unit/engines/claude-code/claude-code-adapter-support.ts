/**
 * Contract tests for the Claude Code adapter on SDK messages captured from Claude Agent SDK
 * 0.3.300 and claude 2.1.286 against the demo vault (test/fixtures/claude-code/, made by
 * scripts/capture-claude-fixtures.ts). The background-subagent capture comes from claude 2.1.302,
 * and the streamed-answer capture from claude 2.1.310.
 */
import { defaultOutwardActionLevels } from "../../../../src/shared/outward-actions.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ApprovalAnswer, QuestionsOutcome, TurnRequest } from "../../../../src/shared/engine-port.ts";
import { type EngineEventPayload } from "../../../../src/shared/events.ts";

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
    askQuestions: () => Promise.resolve<QuestionsOutcome>("declined"),
    signal: new AbortController().signal,
    ...overrides,
  };
}

/** The error that the SDK threw after the captured messages, as the capture script records it. */
interface CapturedThrow {
  readonly type: "eva_capture_error";
  readonly message: string;
}

export type CapturedLine = SDKMessage | CapturedThrow;

export function loadCapture(name: string): CapturedLine[] {
  return readFileSync(join(import.meta.dir, "..", "..", "..", "fixtures", "claude-code", `${name}.jsonl`), "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as CapturedLine);
}

export function isMessage(line: CapturedLine): line is SDKMessage {
  return line.type !== "eva_capture_error";
}

export function resultOf(name: string): SDKMessage {
  const result = loadCapture(name)
    .filter(isMessage)
    .find((message) => message.type === "result");
  if (result === undefined) throw new Error(`The capture ${name} has no result.`);
  return result;
}

/** Plays captured lines back as the SDK sends them: each message in order, then the captured throw. */
export async function* replay(lines: readonly CapturedLine[]): AsyncIterable<SDKMessage> {
  await Promise.resolve();
  for (const line of lines) {
    if (!isMessage(line)) throw new Error(line.message);
    yield line;
  }
}

export async function drain(events: AsyncIterable<EngineEventPayload>): Promise<EngineEventPayload[]> {
  const all: EngineEventPayload[] = [];
  for await (const event of events) all.push(event);
  return all;
}
