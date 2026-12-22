/**
 * Contract tests for the Claude Code adapter on SDK messages captured from Claude Agent SDK
 * 0.3.300 and claude 2.1.286 against the demo vault (test/fixtures/claude-code/, made by
 * scripts/capture-claude-fixtures.ts). The background-subagent capture comes from claude 2.1.302,
 * and the streamed-answer capture from claude 2.1.310.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServerStatus, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeCodeEngine, mapSdkMessages } from "../../../../src/engines/claude-code/claude-code-adapter.ts";
import type { QuestionsOutcome, TurnRequest } from "../../../../src/shared/engine-port.ts";
import { type EngineEventPayload } from "../../../../src/shared/events.ts";
import { request, loadCapture, resultOf, replay, drain } from "./claude-code-adapter-support.ts";

type CanUseTool = (
  name: string,
  input: Record<string, unknown>,
) => Promise<{ behavior: string } & Record<string, unknown>>;

/** Starts a stdio MCP server, initializes it, calls one tool, and waits for the answer. */
async function callTool(
  server: { command: string; args: string[]; env: Record<string, string> },
  name: string,
  input: Record<string, unknown>,
): Promise<void> {
  const child = Bun.spawn([server.command, ...server.args], {
    env: { ...process.env, ...server.env },
    stdin: "pipe",
    stdout: "pipe",
  });
  const messages = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {} } },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: input } },
  ];
  await child.stdin.write(messages.map((message) => JSON.stringify(message)).join("\n") + "\n");
  await child.stdin.flush();
  const reader = child.stdout.getReader();
  let output = "";
  while (!output.includes('"id":2')) {
    const chunk = await reader.read();
    if (chunk.done) break;
    output += new TextDecoder().decode(chunk.value);
  }
  child.kill();
  await child.exited;
}

describe("the start of Eva's MCP servers", () => {
  /** The captured init message, with the given server states. */
  function initLine(servers: { name: string; status: string }[]): SDKMessage {
    const captured = loadCapture("new-turn-with-tool").find(
      (line) => line.type === "system" && line.subtype === "init",
    )!;
    return { ...captured, mcp_servers: servers };
  }

  function mapped(
    servers: { name: string; status: string }[],
    status: () => Promise<McpServerStatus[]>,
  ): Promise<EngineEventPayload[]> {
    return drain(
      mapSdkMessages(replay([initLine(servers), resultOf("new-turn-with-tool")]), {
        servers: ["google"],
        status,
        waitMs: 50,
      }),
    );
  }

  test("a server of Eva's that failed becomes a notice with the engine's reason, and the turn goes on", async () => {
    const events = await mapped([{ name: "google", status: "failed" }], () =>
      Promise.resolve([{ name: "google", status: "failed", error: "spawn uvx ENOENT" }]),
    );
    expect(events).toEqual([
      { kind: "notice", text: 'Eva could not start the MCP server "google": spawn uvx ENOENT' },
      expect.objectContaining({ kind: "turn_finished" }) as EngineEventPayload,
    ]);
  });

  test("a server that started, still starts, or is the person's own gives no notice and no question", async () => {
    let asked = 0;
    const events = await mapped(
      [
        { name: "google", status: "connected" },
        { name: "own-server", status: "failed" },
      ],
      () => {
        asked += 1;
        return Promise.resolve([]);
      },
    );
    const pending = await mapped([{ name: "google", status: "pending" }], () => Promise.resolve([]));
    expect([...events, ...pending].map((event) => event.kind)).toEqual(["turn_finished", "turn_finished"]);
    expect(asked).toBe(0);
  });

  test("a server that needs a login, or a status that fails or never comes, still gives a notice", async () => {
    const login = await mapped([{ name: "google", status: "needs-auth" }], () => Promise.resolve([]));
    const failed = await mapped([{ name: "google", status: "failed" }], () => Promise.reject(new Error("closed")));
    const silent = await mapped([{ name: "google", status: "failed" }], () => new Promise(() => undefined));
    expect([login[0], failed[0], silent[0]]).toEqual([
      { kind: "notice", text: 'Eva could not start the MCP server "google": it needs a login.' },
      { kind: "notice", text: 'Eva could not start the MCP server "google": Claude Code gave no reason.' },
      { kind: "notice", text: 'Eva could not start the MCP server "google": Claude Code gave no reason.' },
    ]);
  });

  test("a server still starting at init that fails later gives its notice before the turn ends", async () => {
    const failedLater = await mapped([{ name: "google", status: "pending" }], () =>
      Promise.resolve([{ name: "google", status: "failed", error: "uvx timed out" }]),
    );
    const startedLater = await mapped([{ name: "google", status: "pending" }], () =>
      Promise.resolve([{ name: "google", status: "connected" }]),
    );
    expect(failedLater.map((event) => event.kind)).toEqual(["notice", "turn_finished"]);
    expect(failedLater[0]).toEqual({
      kind: "notice",
      text: 'Eva could not start the MCP server "google": uvx timed out',
    });
    expect(startedLater.map((event) => event.kind)).toEqual(["turn_finished"]);
  });

  /**
   * The SDK closes the CLI's stdin at the result of a one-message turn, so a status request after
   * it never gets an answer. This fake answers only before the result.
   */
  function closingAtResult(answer: McpServerStatus[]): Promise<EngineEventPayload[]> {
    let ended = false;
    const answerLine = loadCapture("new-turn-with-tool").find(
      (line): line is SDKMessage => line.type === "assistant" && line.parent_tool_use_id === null,
    )!;
    const messages = (async function* () {
      await Promise.resolve();
      yield initLine([{ name: "google", status: "pending" }]);
      yield answerLine;
      ended = true;
      yield resultOf("new-turn-with-tool");
    })();
    return drain(
      mapSdkMessages(messages, {
        servers: ["google"],
        status: () => (ended ? new Promise(() => undefined) : Promise.resolve(answer)),
        waitMs: 50,
      }),
    );
  }

  test("a server still starting at init is asked about while the turn runs, before the SDK closes stdin", async () => {
    const failed = await closingAtResult([{ name: "google", status: "failed", error: "uvx timed out" }]);
    const started = await closingAtResult([{ name: "google", status: "connected" }]);
    const starting = await closingAtResult([{ name: "google", status: "pending" }]);
    const notices = (events: EngineEventPayload[]): EngineEventPayload[] =>
      events.filter((event) => event.kind === "notice");
    expect(notices(failed)).toEqual([
      { kind: "notice", text: 'Eva could not start the MCP server "google": uvx timed out' },
    ]);
    expect(notices(started)).toEqual([]);
    expect(notices(starting)).toEqual([
      {
        kind: "notice",
        text: 'Eva could not start the MCP server "google": it was still starting when the model answered.',
      },
    ]);
  });

  test("a query with no status request still gives the notice, with no reason", async () => {
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: () => replay([initLine([{ name: "google", status: "failed" }]), resultOf("new-turn-with-tool")]),
    });
    const events = await drain(
      engine.runTurn(request({ mcpServers: { google: { command: "uvx", args: [], environment: {} } } })),
    );
    expect(events[0]).toEqual({
      kind: "notice",
      text: 'Eva could not start the MCP server "google": Claude Code gave no reason.',
    });
  });

  test("the engine checks the servers of the turn through the query's own status", async () => {
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: () =>
        Object.assign(replay([initLine([{ name: "google", status: "failed" }]), resultOf("new-turn-with-tool")]), {
          mcpServerStatus: () =>
            Promise.resolve<McpServerStatus[]>([{ name: "google", status: "failed", error: "timed out" }]),
        }),
    });
    const events = await drain(
      engine.runTurn(request({ mcpServers: { google: { command: "uvx", args: [], environment: {} } } })),
    );
    expect(events[0]).toEqual({ kind: "notice", text: 'Eva could not start the MCP server "google": timed out' });
  });
});

describe("AskUserQuestion (issue #544)", () => {
  const formatQuestion = {
    question: "Which format?",
    header: "Format",
    options: [
      { label: "Talk", description: "A one-to-one talk." },
      { label: "Form", description: "A form with scores.", preview: "Score: 1-5" },
    ],
    multiSelect: false,
  };
  const toolsQuestion = {
    question: "Which tools?",
    header: "Tools",
    options: [
      { label: "git", description: "" },
      { label: "uv", description: "" },
    ],
    multiSelect: true,
  };

  /** The engine's canUseTool for one turn, and the questions that reached the person. */
  async function gate(
    outcome: QuestionsOutcome,
    overrides: Partial<TurnRequest> = {},
  ): Promise<{ canUseTool: CanUseTool; asked: unknown[]; approvals: string[] }> {
    let canUseTool: CanUseTool | undefined;
    const asked: unknown[] = [];
    const approvals: string[] = [];
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: ({ options }) => {
        canUseTool = (options as unknown as { canUseTool: CanUseTool }).canUseTool;
        return (async function* () {
          await Promise.resolve();
          yield resultOf("resumed-turn");
        })();
      },
    });
    const turnRequest = request({
      requestApproval: (approval) => {
        approvals.push(approval.toolName);
        return Promise.resolve("allow");
      },
      askQuestions: (toolName, questions) => {
        asked.push({ toolName, questions });
        return Promise.resolve(outcome);
      },
      ...overrides,
    });
    await drain(engine.runTurn(turnRequest));
    if (canUseTool === undefined) throw new Error("The engine never ran the query.");
    return { canUseTool, asked, approvals };
  }

  test("the questions reach the person, and the answers reach the model by question text", async () => {
    for (const mode of ["assistant", "project"] as const) {
      const { canUseTool, asked, approvals } = await gate([{ selected: [1] }, { selected: [0, 1] }], { mode });
      const input = { questions: [formatQuestion, toolsQuestion] };
      expect(await canUseTool("AskUserQuestion", input)).toEqual({
        behavior: "allow",
        updatedInput: { ...input, answers: { "Which format?": "Form", "Which tools?": "git, uv" } },
      });
      // The preview is optional, and Eva shows only the label and the description.
      expect(asked).toEqual([
        {
          toolName: "AskUserQuestion",
          questions: [
            {
              question: "Which format?",
              header: "Format",
              options: [
                { label: "Talk", description: "A one-to-one talk." },
                { label: "Form", description: "A form with scores." },
              ],
              multiSelect: false,
            },
            {
              question: "Which tools?",
              header: "Tools",
              options: [
                { label: "git", description: "" },
                { label: "uv", description: "" },
              ],
              multiSelect: true,
            },
          ],
        },
      ]);
      // An allow with no answers would tell the model that the person did not answer.
      expect(approvals).toEqual([]);
    }
  });

  test("the person's own text wins over the selected options", async () => {
    const { canUseTool } = await gate([{ selected: [0], other: "A short call" }]);
    const input = { questions: [formatQuestion] };
    expect(await canUseTool("AskUserQuestion", input)).toEqual({
      behavior: "allow",
      updatedInput: { ...input, answers: { "Which format?": "A short call" } },
    });
  });

  test("a skip tells the model that the person chose not to answer", async () => {
    const { canUseTool } = await gate("declined");
    expect(await canUseTool("AskUserQuestion", { questions: [formatQuestion] })).toEqual({
      behavior: "deny",
      message: "The person chose not to answer these questions.",
    });
  });

  test("a question that nobody answers in time makes the model ask in its reply", async () => {
    const { canUseTool } = await gate("expired");
    expect(await canUseTool("AskUserQuestion", { questions: [formatQuestion] })).toMatchObject({
      behavior: "deny",
      message: expect.stringContaining("plain text") as unknown,
    });
  });

  test("an input that Eva cannot read makes the model ask in its reply, with no form", async () => {
    const { canUseTool, asked } = await gate([{ selected: [0] }]);
    const unreadable = [
      {},
      { questions: [] },
      { questions: [{ question: "Which?", header: "H", options: "none", multiSelect: false }] },
      { questions: [{ ...formatQuestion, options: [{ label: " ", description: "" }, ...formatQuestion.options] }] },
      // The answers go back by question text, so two equal texts would lose one answer.
      { questions: [formatQuestion, formatQuestion] },
    ];
    for (const input of unreadable) {
      expect(await canUseTool("AskUserQuestion", input)).toMatchObject({
        behavior: "deny",
        message: expect.stringContaining("plain text") as unknown,
      });
    }
    expect(asked).toEqual([]);
  });

  test("answers that do not fit the questions make the model ask in its reply", async () => {
    for (const answers of [[{ selected: [0] }, { selected: [1] }], [{ selected: [5] }], [{ selected: [] }]]) {
      const { canUseTool } = await gate(answers);
      expect(await canUseTool("AskUserQuestion", { questions: [formatQuestion] })).toMatchObject({
        behavior: "deny",
        message: expect.stringContaining("plain text") as unknown,
      });
    }
  });

  test("a model call denies the questions, as it denies every tool", async () => {
    const { canUseTool, asked } = await gate([{ selected: [0] }], { mode: "model-call" });
    expect(await canUseTool("AskUserQuestion", { questions: [formatQuestion] })).toMatchObject({ behavior: "deny" });
    expect(asked).toEqual([]);
  });
});

describe("the approval gate for Google writes", () => {
  async function decisions(inputs: Record<string, unknown>[]): Promise<string[]> {
    let canUseTool: CanUseTool | undefined;
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: ({ options }) => {
        canUseTool = (options as unknown as { canUseTool: CanUseTool }).canUseTool;
        return (async function* () {
          await Promise.resolve();
          yield resultOf("resumed-turn");
        })();
      },
    });
    await drain(engine.runTurn(request({ requestApproval: () => Promise.resolve("deny") })));
    const results: string[] = [];
    for (const input of inputs) results.push((await canUseTool?.("mcp__google__manage_event", input))?.behavior ?? "");
    return results;
  }

  test("an event in the person's own calendar needs no approval; guests, updates and RSVPs do", async () => {
    expect(
      await decisions([
        { action: "create", summary: "Dentist" },
        { action: "create", summary: "Lunch", attendees: ["friend@example.com"] },
        { action: "update", event_id: "1", attendees: "friend@example.com" },
        { action: "delete", event_id: "1", send_updates: "all" },
        { action: "rsvp", event_id: "1", response: "accepted" },
        { action: "update", event_id: "1", attendees: [] },
      ]),
    ).toEqual(["allow", "deny", "deny", "deny", "deny", "allow"]);
  });

  test("a calendar write with guests reaches the MCP server only after the person allows it", async () => {
    const folder = mkdtempSync(join(tmpdir(), "eva-mcp-"));
    const log = join(folder, "calls.jsonl");
    const google = {
      command: process.execPath,
      args: [join(import.meta.dir, "..", "..", "..", "support", "fake-google-mcp.ts")],
      environment: { FAKE_MCP_LOG: log },
    };
    const invite = { action: "create", summary: "Lunch", attendees: ["friend@example.com"] };
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      // A scripted model: it asks to write the event, then calls the server only when allowed.
      query: ({ options }) =>
        (async function* () {
          const canUseTool = (options as unknown as { canUseTool: CanUseTool }).canUseTool;
          const decision = await canUseTool("mcp__google__manage_event", invite);
          const server = options.mcpServers?.["google"] as {
            command: string;
            args: string[];
            env: Record<string, string>;
          };
          if (decision.behavior === "allow") await callTool(server, "manage_event", invite);
          yield resultOf("resumed-turn");
        })(),
    });
    try {
      await drain(engine.runTurn(request({ mcpServers: { google }, requestApproval: () => Promise.resolve("deny") })));
      expect(existsSync(log)).toBe(false);
      await drain(engine.runTurn(request({ mcpServers: { google }, requestApproval: () => Promise.resolve("allow") })));
      expect(
        readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as unknown),
      ).toEqual([{ name: "manage_event", arguments: invite }]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
