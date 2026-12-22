/**
 * Contract tests for the Claude Code adapter on SDK messages captured from Claude Agent SDK
 * 0.3.300 and claude 2.1.286 against the demo vault (test/fixtures/claude-code/, made by
 * scripts/capture-claude-fixtures.ts). The background-subagent capture comes from claude 2.1.302,
 * and the streamed-answer capture from claude 2.1.310.
 */
import { describe, expect, test } from "bun:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeCodeEngine, mapSdkMessages } from "../../../../src/engines/claude-code/claude-code-adapter.ts";
import { isTurnEnd, type EngineEventPayload } from "../../../../src/shared/events.ts";
import {
  request,
  type CapturedLine,
  loadCapture,
  isMessage,
  resultOf,
  replay,
  drain,
} from "./claude-code-adapter-support.ts";

function collect(lines: readonly CapturedLine[]): Promise<EngineEventPayload[]> {
  return drain(mapSdkMessages(replay(lines)));
}

describe("mapSdkMessages", () => {
  test("a turn with a tool becomes tool, text and finish events", async () => {
    // The engine sends each content block, thinking included, as its own assistant message.
    expect(await collect(loadCapture("new-turn-with-tool"))).toEqual([
      {
        kind: "tool_started",
        toolUseId: "toolu_01NPDs4NS42mRQR6bQNg4M83",
        name: "Read",
        category: "tool",
        summary: "Read /demo-vault\\Methods\\Morning Routine.md",
        input: JSON.stringify({ file_path: "/demo-vault\\Methods\\Morning Routine.md" }, null, 2),
      },
      {
        kind: "tool_finished",
        toolUseId: "toolu_01NPDs4NS42mRQR6bQNg4M83",
        isError: false,
        output: "1\t# Morning Routine\n2\t\n3\t1. Drink water.\n4\t2. Stretch.\n5\t",
      },
      { kind: "text", text: "The first step is: **Drink water.**", messageId: "9b600d45-5cf5-4963-b739-36803a54eb85" },
      {
        kind: "turn_finished",
        engineSessionId: "23f67f49-0cd8-446e-bb55-73d761e7c1a3",
        lastMessageId: "9b600d45-5cf5-4963-b739-36803a54eb85",
        usage: { inputTokens: 18, outputTokens: 267, cacheReadTokens: 46_966, cacheWriteTokens: 3453 },
        costUsd: 0.013937600000000001,
        // The context of the last call (8 + 25,062 + 295), not the sum over the turn's two calls.
        contextTokens: 25_365,
        contextWindow: 200_000,
        model: "claude-haiku-4-5-20251001",
      },
    ]);
  });

  test("a synthetic message with no usage keeps the context of the last real call", async () => {
    const lines = loadCapture("new-turn-with-tool");
    const lastAssistant = lines.findLast((line) => line.type === "assistant")!;
    const usage = { ...lastAssistant.message.usage, input_tokens: 0, cache_read_input_tokens: 0 };
    lines.splice(lines.indexOf(lastAssistant) + 1, 0, {
      ...lastAssistant,
      uuid: "00000000-0000-0000-0000-000000000000",
      message: { ...lastAssistant.message, content: [], usage: { ...usage, cache_creation_input_tokens: 0 } },
    });
    expect((await collect(lines)).at(-1)).toMatchObject({ kind: "turn_finished", contextTokens: 25_365 });
  });

  test("a turn with no usage at all has no context", async () => {
    const events = await collect([resultOf("new-turn-with-tool")]);
    expect(events.at(-1)).toMatchObject({ kind: "turn_finished", contextTokens: null });
  });

  test("the context window is the one of the model that answered, not of a helper model", async () => {
    const lines = loadCapture("new-turn-with-tool").filter(isMessage);
    const result = lines.find((line) => line.type === "result")!;
    const main = result.modelUsage["claude-haiku-4-5-20251001"]!;
    lines.splice(lines.indexOf(result), 1, {
      ...result,
      modelUsage: { "claude-helper": { ...main, contextWindow: 50_000 }, "claude-haiku-4-5-20251001": main },
    });
    expect((await collect(lines)).at(-1)).toMatchObject({ kind: "turn_finished", contextWindow: 200_000 });
  });

  test("a synthetic message with no usage keeps the model of the last real call", async () => {
    const lines = loadCapture("new-turn-with-tool").filter(isMessage);
    const lastAssistant = lines.findLast((line) => line.type === "assistant")!;
    const result = lines.find((line) => line.type === "result")!;
    const main = result.modelUsage["claude-haiku-4-5-20251001"]!;
    const noUsage = { ...lastAssistant.message.usage, input_tokens: 0, cache_read_input_tokens: 0 };
    lines.splice(lines.indexOf(lastAssistant) + 1, 0, {
      ...lastAssistant,
      uuid: "00000000-0000-0000-0000-000000000000",
      message: {
        ...lastAssistant.message,
        model: "<synthetic>",
        content: [],
        usage: { ...noUsage, cache_creation_input_tokens: 0 },
      },
    });
    lines.splice(lines.indexOf(result), 1, {
      ...result,
      modelUsage: { "claude-helper": { ...main, contextWindow: 50_000 }, "claude-haiku-4-5-20251001": main },
    });
    expect((await collect(lines)).at(-1)).toMatchObject({
      kind: "turn_finished",
      contextWindow: 200_000,
      model: "claude-haiku-4-5-20251001",
    });
  });

  test("a turn whose model the usage does not name has no context window, so Eva guesses no limit", async () => {
    const result = resultOf("new-turn-with-tool");
    if (result.type !== "result") throw new Error("The capture has no result.");
    const main = result.modelUsage["claude-haiku-4-5-20251001"]!;
    const two = { ...result, modelUsage: { a: main, b: { ...main, contextWindow: 50_000 } } };
    expect((await collect([two])).at(-1)).toMatchObject({ kind: "turn_finished", contextWindow: null });
    // With one model only, that model answered.
    const one = { ...result, modelUsage: { a: main } };
    expect((await collect([one])).at(-1)).toMatchObject({ kind: "turn_finished", contextWindow: 200_000 });
  });

  test("an error result becomes one turn_failed with the engine's own errors", async () => {
    // The SDK throws after this result. The map stops at the result, so the throw adds no second turn end.
    expect(await collect(loadCapture("missing-session"))).toEqual([
      { kind: "turn_failed", reason: "No conversation found with session ID: 71ddf508-567d-4246-a030-be41cfcdb43e" },
    ]);
  });

  test("a subagent's work becomes task events, and its inner messages stay out of the conversation", async () => {
    const agentToolUseId = "toolu_01BECqHSvNztXpQRA8tYD8gk";
    const events = await collect(loadCapture("subagent-task"));
    expect(events.slice(0, -1)).toEqual([
      {
        kind: "tool_started",
        toolUseId: agentToolUseId,
        name: "Agent",
        category: "tool",
        summary: "Agent Read file and report title",
        input: expect.any(String) as string,
      },
      {
        kind: "task_changed",
        taskId: "af535f9743f2b5266",
        description: "Read file and report title",
        state: "running",
      },
      {
        kind: "task_changed",
        taskId: "af535f9743f2b5266",
        description:
          "The title of the document is **Morning Routine**. It appears as the main heading (H1) at the top of the file.",
        state: "done",
      },
      { kind: "tool_finished", toolUseId: agentToolUseId, isError: false, output: expect.any(String) as string },
      {
        kind: "text",
        text: "The title of the document is **Morning Routine**.",
        messageId: "23da7ae4-ae23-4ee9-83a9-1eecd4823018",
      },
    ]);
    expect(events.at(-1)).toMatchObject({
      kind: "turn_finished",
      engineSessionId: "2077aab6-56f1-451d-91b6-ad749aed93ec",
    });
  });

  test("a background subagent keeps the turn open until its follow-up answer, with one end (issue #70)", async () => {
    // The engine sends a result, then the subagent's work, then a second turn with its own result.
    const agentToolUseId = "toolu_01VWSzFjZEZ8CBgmiDqcysZk";
    expect(await collect(loadCapture("background-subagent"))).toEqual([
      // The capture's account was near its overage limit.
      {
        kind: "usage_limit",
        status: "warning",
        window: "overage",
        usedPercent: 99,
        resetsAt: "2026-11-01T00:00:00.000Z",
      },
      {
        kind: "tool_started",
        toolUseId: agentToolUseId,
        name: "Agent",
        category: "tool",
        summary: "Agent Read morning routine title",
        input: expect.any(String) as string,
      },
      {
        kind: "task_changed",
        taskId: "a28189aab45e77534",
        description: "Read morning routine title",
        state: "running",
      },
      { kind: "tool_finished", toolUseId: agentToolUseId, isError: false, output: expect.any(String) as string },
      {
        kind: "text",
        text: "I started a background subagent to read `Methods/Morning Routine.md` and report its title; I'll share the result when it arrives.",
        messageId: "d8c9c165-1864-42c0-888d-100fc1f7e696",
      },
      { kind: "task_changed", taskId: "a28189aab45e77534", description: "Morning Routine", state: "done" },
      {
        kind: "text",
        text: "The subagent reports the title of `Methods/Morning Routine.md` as **Morning Routine**.",
        messageId: "dc39ab4d-cb27-4c7b-92a8-e549da7b8e4d",
      },
      {
        kind: "turn_finished",
        engineSessionId: "46a21574-ea52-4c3e-aef8-94fd72c6ca82",
        lastMessageId: "dc39ab4d-cb27-4c7b-92a8-e549da7b8e4d",
        // Each result counts only its own turn, so the end sums them.
        usage: { inputTokens: 8, outputTokens: 321, cacheReadTokens: 47_693, cacheWriteTokens: 7141 },
        // The cost is a running total, so the last result holds the whole turn.
        costUsd: 0.003285575,
        contextTokens: 18_853,
        contextWindow: 1_000_000,
        model: "claude-haiku-5-5",
      },
    ]);
  });

  test("a stop while a background subagent works fails the turn, so the person sees it stopped", async () => {
    // The abort makes the SDK throw after the first result. The engine turns the throw into turn_failed.
    const lines = loadCapture("background-subagent");
    const firstResult = lines.findIndex((line) => line.type === "result");
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: () =>
        replay([...lines.slice(0, firstResult + 1), { type: "eva_capture_error", message: "Operation aborted" }]),
    });
    const events = await drain(engine.runTurn(request()));
    expect(events.filter(isTurnEnd)).toEqual([{ kind: "turn_failed", reason: "Operation aborted" }]);
  });

  test("an error result after a success result is the one turn end", async () => {
    const lines = [...loadCapture("new-turn-with-tool"), ...loadCapture("missing-session")];
    const events = await collect(lines);
    expect(events.filter(isTurnEnd).map((event) => event.kind)).toEqual(["turn_failed"]);
  });

  test("a subagent that does not complete becomes a failed task", async () => {
    // The capture has no failed subagent: this is its captured notification with another status.
    const notification = loadCapture("subagent-task").find(
      (line) => line.type === "system" && "subtype" in line && line.subtype === "task_notification",
    );
    const failed = { ...(notification as object), status: "failed" } as unknown as SDKMessage;
    const events = await collect([failed, resultOf("subagent-task")]);
    expect(events.map((event) => event.kind)).toEqual(["task_changed", "turn_finished"]);
    expect(events[0]).toMatchObject({ taskId: "af535f9743f2b5266", state: "failed" });
  });

  test("a Bash tool call is a command", async () => {
    // The captures run no shell: this is the captured Read call renamed to Bash.
    const read = loadCapture("new-turn-with-tool")
      .filter(isMessage)
      .find(
        (message) => message.type === "assistant" && message.message.content.some((block) => block.type === "tool_use"),
      ) as Extract<SDKMessage, { type: "assistant" }>;
    const bash = {
      ...read,
      message: {
        ...read.message,
        content: read.message.content.map((block) =>
          block.type === "tool_use" ? { ...block, name: "Bash", input: { command: "ls" } } : block,
        ),
      },
    } as SDKMessage;
    const events = await collect([bash, resultOf("new-turn-with-tool")]);
    expect(events[0]).toMatchObject({ kind: "tool_started", name: "Bash", category: "command", summary: "ls" });
  });

  test("each streamed piece of the main text becomes a text_delta, before the whole text", async () => {
    const events = await collect(loadCapture("streamed-answer"));
    expect(events.slice(8).map((event) => event.kind)).toEqual(["text", "turn_finished"]);
    expect(events.slice(0, 8)).toEqual([
      { kind: "text_delta", text: "W", startsBlock: true },
      { kind: "text_delta", text: "ake" },
      { kind: "text_delta", text: " up on" },
      { kind: "text_delta", text: " time, dr" },
      { kind: "text_delta", text: "ink a gl" },
      { kind: "text_delta", text: "ass of water, and get" },
      { kind: "text_delta", text: " some s" },
      { kind: "text_delta", text: "unlight." },
    ]);
  });

  /** The captured stream line of this event type, with its event and parent changed. */
  function streamLine(type: string, event: object = {}, parentToolUseId: string | null = null): SDKMessage {
    const line = loadCapture("streamed-answer").find(
      (captured) => captured.type === "stream_event" && captured.event.type === type,
    );
    if (line === undefined) throw new Error(`The capture has no ${type} stream event.`);
    const captured = line as SDKMessage & { event: object };
    return { ...captured, event: { ...captured.event, ...event }, parent_tool_use_id: parentToolUseId } as SDKMessage;
  }

  test("thinking, empty pieces and a subagent's text stay out; a block that starts again is marked", async () => {
    // The capture has none of these cases: they are its stream lines with another event or parent.
    const piece = (text: string): object => ({ delta: { type: "text_delta", text } });
    const lines = [
      streamLine("message_start"),
      streamLine("content_block_delta", { delta: { type: "thinking_delta", thinking: "hmm" } }),
      streamLine("content_block_start", { index: 1 }),
      streamLine("content_block_delta", { index: 1, ...piece("") }),
      streamLine("content_block_delta", { index: 1, ...piece("The first ") }),
      streamLine("content_block_delta", { index: 1, ...piece("step") }),
      streamLine("content_block_start", {}, "toolu_1"),
      streamLine("content_block_delta", piece("inner"), "toolu_1"),
      // A model call that runs again starts its text block again.
      streamLine("content_block_start"),
      streamLine("content_block_delta", piece("The first ")),
      resultOf("new-turn-with-tool"),
    ];
    const events = await collect(lines);
    expect(events.filter((event) => event.kind === "text_delta")).toEqual([
      { kind: "text_delta", text: "The first ", startsBlock: true },
      { kind: "text_delta", text: "step" },
      { kind: "text_delta", text: "The first ", startsBlock: true },
    ]);
    expect(events).toHaveLength(4);
  });

  test("text from inside a subagent stays out of the conversation", async () => {
    // The foreground capture has no inner text: this is the captured answer moved inside the subagent.
    const answer = loadCapture("subagent-task")
      .filter(isMessage)
      .findLast((message) => message.type === "assistant");
    const inner = { ...(answer as object), parent_tool_use_id: "toolu_01BECqHSvNztXpQRA8tYD8gk" } as SDKMessage;
    const events = await collect([inner, resultOf("subagent-task")]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "turn_finished", lastMessageId: null });
  });

  test("init, thinking and plain allowed rate limit messages are ignored", async () => {
    const other = loadCapture("new-turn-with-tool").filter(
      (line) => line.type === "system" || line.type === "rate_limit_event",
    );
    expect(other.map((line) => line.type)).toContain("rate_limit_event");
    expect(await collect([...other, resultOf("new-turn-with-tool")])).toHaveLength(1);
  });

  /** The captured rate limit message, with the state of a window near or past its limit. */
  function rateLimitLine(info: Record<string, unknown>): SDKMessage {
    const captured = loadCapture("new-turn-with-tool").find((line) => line.type === "rate_limit_event")!;
    return { ...captured, rate_limit_info: { ...captured.rate_limit_info, ...info } };
  }

  test("a window near its limit becomes a usage warning with a whole percent and an ISO reset time", async () => {
    const warning = rateLimitLine({ status: "allowed_warning", utilization: 0.856 });
    expect(await collect([warning])).toEqual([
      {
        kind: "usage_limit",
        status: "warning",
        window: "five_hour",
        usedPercent: 86,
        resetsAt: "2026-10-18T00:50:00.000Z",
      },
    ]);
  });

  test("a refused turn becomes a usage refusal for its window", async () => {
    const rejected = rateLimitLine({ status: "rejected", rateLimitType: "seven_day", utilization: 1 });
    expect(await collect([rejected])).toEqual([
      {
        kind: "usage_limit",
        status: "rejected",
        window: "seven_day",
        usedPercent: 100,
        resetsAt: "2026-10-18T00:50:00.000Z",
      },
    ]);
  });

  test("the weekly window that includes extra usage is the weekly window", async () => {
    const weekly = rateLimitLine({ status: "rejected", rateLimitType: "seven_day_overage_included" });
    expect(await collect([weekly])).toMatchObject([{ kind: "usage_limit", window: "seven_day" }]);
  });

  test("a number that is not finite gives null, never a crash", async () => {
    const bad = rateLimitLine({
      status: "allowed_warning",
      utilization: Number.NaN,
      resetsAt: Number.POSITIVE_INFINITY,
    });
    expect(await collect([bad])).toEqual([
      { kind: "usage_limit", status: "warning", window: "five_hour", usedPercent: null, resetsAt: null },
    ]);
  });

  test("a missing or unknown field gives null or other, never a crash", async () => {
    const bare = rateLimitLine({
      status: "rejected",
      rateLimitType: "a_new_window",
      utilization: undefined,
      resetsAt: undefined,
    });
    expect(await collect([bare])).toEqual([
      { kind: "usage_limit", status: "rejected", window: "other", usedPercent: null, resetsAt: null },
    ]);
  });

  /** A refused turn as Claude Code ends it: its own line in UTC, an error result, then the SDK's throw. */
  function refusedTurn(): CapturedLine[] {
    const lines = loadCapture("new-turn-with-tool").filter(isMessage);
    const assistant = lines.find((line) => line.type === "assistant")!;
    const result = resultOf("new-turn-with-tool");
    const engineLine = "You've hit your session limit · resets 6:50pm (UTC)";
    return [
      rateLimitLine({ status: "rejected", utilization: 1 }),
      {
        ...assistant,
        message: { ...assistant.message, model: "<synthetic>", content: [{ type: "text", text: engineLine }] },
      } as SDKMessage,
      { ...result, is_error: true, result: engineLine } as SDKMessage,
      { type: "eva_capture_error", message: `Claude Code returned an error result: ${engineLine}` },
    ];
  }

  test("a refused turn shows Eva's line only, never the engine's line with its UTC time", async () => {
    const events = await drain(
      new ClaudeCodeEngine({ executable: "/bin/claude", query: () => replay(refusedTurn()) }).runTurn(request()),
    );
    expect(events).toMatchObject([
      { kind: "usage_limit", status: "rejected" },
      { kind: "turn_failed", reason: "Claude Code refused the turn at the usage limit." },
    ]);
    expect(events).toHaveLength(2);
  });
});

describe("an expired login", () => {
  /** A turn as Claude Code ends it when its token no longer works: its own line, an error result, then the SDK's throw. */
  function expiredTurn(): CapturedLine[] {
    const lines = loadCapture("new-turn-with-tool").filter(isMessage);
    const assistant = lines.find((line) => line.type === "assistant")!;
    const result = resultOf("new-turn-with-tool");
    const engineLine = "Invalid API key · Please run /login";
    return [
      {
        ...assistant,
        error: "authentication_failed",
        message: { ...assistant.message, model: "<synthetic>", content: [{ type: "text", text: engineLine }] },
      } as SDKMessage,
      { ...result, is_error: true, result: engineLine } as SDKMessage,
      { type: "eva_capture_error", message: `Claude Code returned an error result: ${engineLine}` },
    ];
  }

  test("fails the turn with the login flag and Eva's line, never the engine's line with its terminal fix", async () => {
    const events = await drain(
      new ClaudeCodeEngine({ executable: "/bin/claude", query: () => replay(expiredTurn()) }).runTurn(request()),
    );
    expect(events).toEqual([
      {
        kind: "turn_failed",
        reason: "The Claude Code login expired. Log in again in Settings, AI engines, Claude Code.",
        loginExpired: true,
      },
    ]);
  });

  test("with a provider, a refused key names the provider's key, and keeps the login flag for the alert (#1215)", async () => {
    const environment = { ANTHROPIC_BASE_URL: "https://api.example.com/anthropic" };
    const events = await drain(
      new ClaudeCodeEngine({ executable: "/bin/claude", query: () => replay(expiredTurn()) }).runTurn(
        request({ environment }),
      ),
    );
    expect(events).toEqual([
      {
        kind: "turn_failed",
        reason:
          "The provider refused its API key. Save a new key in Settings, AI engines, Claude Code with another provider.",
        loginExpired: true,
      },
    ]);
  });

  test("an error of a subagent's message is not the turn's login", async () => {
    const lines = expiredTurn();
    const [assistant] = lines as [Extract<SDKMessage, { type: "assistant" }>];
    lines[0] = { ...assistant, parent_tool_use_id: "tool-1" };
    const events = await collect(lines.slice(0, 2));
    expect(events.some((event) => event.kind === "turn_failed" && event.loginExpired === true)).toBe(false);
  });
});
