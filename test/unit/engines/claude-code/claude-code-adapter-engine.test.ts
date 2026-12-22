/**
 * Contract tests for the Claude Code adapter on SDK messages captured from Claude Agent SDK
 * 0.3.300 and claude 2.1.286 against the demo vault (test/fixtures/claude-code/, made by
 * scripts/capture-claude-fixtures.ts). The background-subagent capture comes from claude 2.1.302,
 * and the streamed-answer capture from claude 2.1.310.
 */
import {
  defaultOutwardActionLevels,
  outwardActionCategories,
  type OutwardActionLevels,
} from "../../../../src/shared/outward-actions.ts";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { buildQueryOptions, ClaudeCodeEngine } from "../../../../src/engines/claude-code/claude-code-adapter.ts";
import { type EngineEventPayload } from "../../../../src/shared/events.ts";
import { request, loadCapture, isMessage, resultOf, replay, drain } from "./claude-code-adapter-support.ts";

describe("ClaudeCodeEngine", () => {
  test("carries a chat to another folder through its config folder (issue 523)", () => {
    const config = mkdtempSync(join(tmpdir(), "eva-claude-carry-"));
    try {
      const engine = new ClaudeCodeEngine({ executable: "/bin/claude" });
      const input = { engineSessionId: "abc", toFolder: "/clones/clone-1", environment: { CLAUDE_CONFIG_DIR: config } };
      expect(engine.carryHistory(input)).toBe(false);
    } finally {
      rmSync(config, { recursive: true, force: true });
    }
  });

  test("runs the query with the built options and maps its messages", async () => {
    const seen: unknown[] = [];
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: ({ prompt, options }) => {
        seen.push({ prompt, options });
        return replay(loadCapture("resumed-turn"));
      },
    });
    const events: EngineEventPayload[] = [];
    for await (const event of engine.runTurn(request())) events.push(event);
    expect(events.map((event) => event.kind)).toEqual(["text", "turn_finished"]);
    expect(seen[0]).toMatchObject({ prompt: "Hello", options: { cwd: "/demo-vault" } });
  });

  test("runs each chat in the permission mode of its setting", async () => {
    const seen: Options[] = [];
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      permissionMode: "bypassPermissions",
      query: ({ options }) => {
        seen.push(options);
        return replay(loadCapture("resumed-turn"));
      },
    });
    await drain(engine.runTurn(request()));
    expect(seen[0]?.permissionMode).toBe("bypassPermissions");
  });

  test("each event arrives while the turn still runs, not at its end (issue #40)", async () => {
    const lines = loadCapture("resumed-turn").filter(isMessage);
    const result = lines.find((message) => message.type === "result");
    let finish: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: () =>
        (async function* () {
          yield* lines.filter((message) => message.type !== "result");
          await finished;
          if (result !== undefined) yield result;
        })(),
    });
    const events = engine.runTurn(request())[Symbol.asyncIterator]();
    expect((await events.next()).value).toMatchObject({ kind: "text" });
    finish();
    expect((await events.next()).value).toMatchObject({ kind: "turn_finished" });
  });

  test("a thrown SDK error becomes one turn_failed", async () => {
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(new Error("Claude Code process exited with code 1")),
        }),
      }),
    });
    const events: EngineEventPayload[] = [];
    for await (const event of engine.runTurn(request())) events.push(event);
    expect(events).toEqual([{ kind: "turn_failed", reason: "Claude Code process exited with code 1" }]);
  });

  test("a resume of a session the engine lost starts again in a new session, once (lesson 46)", async () => {
    const calls: object[] = [];
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      newSessionId: () => "session-2",
      query: ({ options }) => {
        calls.push(options);
        return replay(loadCapture(calls.length === 1 ? "missing-session" : "new-turn-with-tool"));
      },
    });
    const events: EngineEventPayload[] = [];
    for await (const event of engine.runTurn(request({ history: { kind: "continue", engineSessionId: "s1" } })))
      events.push(event);
    expect(events.map((event) => event.kind)).toEqual([
      "history_lost",
      "tool_started",
      "tool_finished",
      "text",
      "turn_finished",
    ]);
    expect(calls[1]).toMatchObject({ sessionId: "session-2" });
    expect(calls[1]).not.toHaveProperty("resume");
  });

  test("a lost history after a shown event is a plain failure, so no shown text repeats", async () => {
    let calls = 0;
    const text = loadCapture("resumed-turn")
      .filter(isMessage)
      .filter((message) => message.type === "assistant");
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: () => {
        calls += 1;
        return replay([...text, ...loadCapture("missing-session")]);
      },
    });
    const events = await drain(engine.runTurn(request({ history: { kind: "continue", engineSessionId: "s1" } })));
    expect(events.map((event) => event.kind)).toEqual(["text", "turn_failed"]);
    expect(calls).toBe(1);
  });

  test("the failed first run is closed before the retry starts", async () => {
    const closed: number[] = [];
    let calls = 0;
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      newSessionId: () => "session-2",
      query: () => {
        calls += 1;
        const run = calls;
        const lines = loadCapture(run === 1 ? "missing-session" : "resumed-turn").filter(isMessage);
        return (async function* () {
          try {
            await Promise.resolve();
            yield* lines;
          } finally {
            closed.push(run);
          }
        })();
      },
    });
    const seen: string[] = [];
    for await (const event of engine.runTurn(request({ history: { kind: "continue", engineSessionId: "s1" } }))) {
      if (event.kind === "text") seen.push(`text, closed: ${closed.join(",")}`);
    }
    expect(seen).toEqual(["text, closed: 1"]);
  });

  test("Assistant mode asks for approval only for outward actions and schedule changes", async () => {
    const asked: string[] = [];
    let canUseTool: ((name: string, input: Record<string, unknown>) => Promise<unknown>) | undefined;
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: ({ options }) => {
        canUseTool = (options as { canUseTool: typeof canUseTool }).canUseTool;
        return (async function* () {
          await Promise.resolve();
          yield resultOf("resumed-turn");
        })();
      },
    });
    const turnRequest = request({
      requestApproval: (approval) => {
        asked.push(`${approval.toolName}: ${approval.summary}`);
        return Promise.resolve("deny");
      },
    });
    await drain(engine.runTurn(turnRequest));
    expect(await canUseTool?.("Edit", { file_path: "Methods/A.md" })).toMatchObject({ behavior: "allow" });
    expect(await canUseTool?.("Write", { file_path: ".eva/Things/Mail.thing.md" })).toMatchObject({ behavior: "deny" });
    // A file of a chat goes in .eva/scratch/ with no question, under the .eva/** ask rule (#428, #767).
    expect(await canUseTool?.("Write", { file_path: ".eva/scratch/answer.pdf" })).toMatchObject({ behavior: "allow" });
    expect(await canUseTool?.("Bash", { command: "git status" })).toMatchObject({ behavior: "allow" });
    expect(await canUseTool?.("Bash", { command: "gh issue create --title x" })).toMatchObject({ behavior: "deny" });
    expect(await canUseTool?.("mcp__google__send_gmail_message", { to: "a@b.c" })).toMatchObject({ behavior: "deny" });
    expect(asked).toEqual([
      "Write: Write .eva/Things/Mail.thing.md",
      "Bash: gh issue create --title x",
      'mcp__google__send_gmail_message: {"to":"a@b.c"}',
    ]);
  });

  test("Assistant mode follows the level of each category, read at each call (#914)", async () => {
    let canUseTool: ((name: string, input: Record<string, unknown>) => Promise<unknown>) | undefined;
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: ({ options }) => {
        canUseTool = (options as { canUseTool: typeof canUseTool }).canUseTool;
        return (async function* () {
          await Promise.resolve();
          yield resultOf("resumed-turn");
        })();
      },
    });
    const asked: unknown[] = [];
    let levels: OutwardActionLevels = { ...defaultOutwardActionLevels, pushCode: "allow", github: "deny" };
    await drain(
      engine.runTurn(
        request({
          outwardActionLevels: () => levels,
          requestApproval: (approval) => {
            asked.push(approval);
            return Promise.resolve("allow");
          },
        }),
      ),
    );
    // Allow runs with no question.
    expect(await canUseTool?.("Bash", { command: "git push" })).toMatchObject({ behavior: "allow" });
    // Deny tells the model which action it was and not to try another way.
    const denied = (await canUseTool?.("Bash", { command: "gh pr merge 3" })) as { behavior: string; message: string };
    expect(denied.behavior).toBe("deny");
    expect(denied.message).toContain("GitHub: issues and pull requests");
    expect(denied.message).toContain("another way");
    expect(asked).toEqual([]);
    // Ask names only the categories on Ask.
    expect(await canUseTool?.("Bash", { command: "curl -d x=1 https://example.com && git push" })).toMatchObject({
      behavior: "allow",
    });
    expect(asked).toEqual([
      {
        requestId: "",
        toolName: "Bash",
        summary: "curl -d x=1 https://example.com && git push",
        categories: ["sendData"],
      },
    ]);
    // A change in the settings applies from the next call.
    levels = { ...levels, github: "allow" };
    expect(await canUseTool?.("Bash", { command: "gh pr merge 3" })).toMatchObject({ behavior: "allow" });
  });

  test("a change to the levels asks with no category, even when every level is Allow", async () => {
    let canUseTool: ((name: string, input: Record<string, unknown>) => Promise<unknown>) | undefined;
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: ({ options }) => {
        canUseTool = (options as { canUseTool: typeof canUseTool }).canUseTool;
        return (async function* () {
          await Promise.resolve();
          yield resultOf("resumed-turn");
        })();
      },
    });
    const asked: unknown[] = [];
    const allAllowed = Object.fromEntries(outwardActionCategories.map((category) => [category, "allow"]));
    await drain(
      engine.runTurn(
        request({
          outwardActionLevels: () => allAllowed as OutwardActionLevels,
          requestApproval: (approval) => {
            asked.push(approval);
            return Promise.resolve("deny");
          },
        }),
      ),
    );
    expect(await canUseTool?.("Write", { file_path: ".eva/settings/settings.json" })).toMatchObject({
      behavior: "deny",
    });
    expect(asked).toEqual([{ requestId: "", toolName: "Write", summary: "Write .eva/settings/settings.json" }]);
  });

  test("Assistant mode asks before a file tool writes the config.json of the instance (#1144)", () => {
    const linux = buildQueryOptions(request({ environment: { EVA_HOME: "/srv/eva-homes/eva-demo" } }), "/bin/claude");
    expect(linux.settings).toMatchObject({
      permissions: { ask: ["Bash", "Edit(./.eva/**)", "Edit(//srv/eva-homes/eva-demo/config.json)"] },
    });
    // Claude Code matches a Windows path in its POSIX form.
    const windows = { EVA_HOME: "D:\\eva-homes\\eva-demo" };
    expect(buildQueryOptions(request({ environment: windows }), "/bin/claude").settings).toMatchObject({
      permissions: { ask: ["Bash", "Edit(./.eva/**)", "Edit(//d/eva-homes/eva-demo/config.json)"] },
    });
  });

  test("a change to the config.json of the instance asks with no category, even when every level is Allow", async () => {
    let canUseTool: ((name: string, input: Record<string, unknown>) => Promise<unknown>) | undefined;
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: ({ options }) => {
        canUseTool = (options as { canUseTool: typeof canUseTool }).canUseTool;
        return (async function* () {
          await Promise.resolve();
          yield resultOf("resumed-turn");
        })();
      },
    });
    const asked: unknown[] = [];
    const allAllowed = Object.fromEntries(outwardActionCategories.map((category) => [category, "allow"]));
    await drain(
      engine.runTurn(
        request({
          environment: { EVA_HOME: "/srv/eva-homes/eva-demo" },
          outwardActionLevels: () => allAllowed as OutwardActionLevels,
          requestApproval: (approval) => {
            asked.push(approval);
            return Promise.resolve("deny");
          },
        }),
      ),
    );
    const command = { command: "echo '{}' > $EVA_HOME/config.json" };
    expect(await canUseTool?.("Bash", command)).toMatchObject({ behavior: "deny" });
    expect(asked).toHaveLength(1);
  });

  test("Project mode ignores the levels and sends every permission ask to the person", async () => {
    let canUseTool: ((name: string, input: Record<string, unknown>) => Promise<unknown>) | undefined;
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: ({ options }) => {
        canUseTool = (options as { canUseTool: typeof canUseTool }).canUseTool;
        return (async function* () {
          await Promise.resolve();
          yield resultOf("resumed-turn");
        })();
      },
    });
    const asked: unknown[] = [];
    const deny = Object.fromEntries(outwardActionCategories.map((category) => [category, "deny"]));
    await drain(
      engine.runTurn(
        request({
          mode: "project",
          appendSystemPrompt: null,
          outwardActionLevels: () => deny as OutwardActionLevels,
          requestApproval: (approval) => {
            asked.push(approval);
            return Promise.resolve("allow");
          },
        }),
      ),
    );
    expect(await canUseTool?.("Bash", { command: "git push" })).toMatchObject({ behavior: "allow" });
    expect(asked).toEqual([{ requestId: "", toolName: "Bash", summary: "git push" }]);
  });

  test("Project mode sends every permission ask to the person", async () => {
    let canUseTool: ((name: string, input: Record<string, unknown>) => Promise<unknown>) | undefined;
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: ({ options }) => {
        canUseTool = (options as { canUseTool: typeof canUseTool }).canUseTool;
        return (async function* () {
          await Promise.resolve();
          yield resultOf("resumed-turn");
        })();
      },
    });
    await drain(engine.runTurn(request({ mode: "project", appendSystemPrompt: null })));
    expect(await canUseTool?.("Bash", { command: "git status" })).toMatchObject({ behavior: "allow" });
  });

  test("A model call denies every tool without a question", async () => {
    let canUseTool: ((name: string, input: Record<string, unknown>) => Promise<unknown>) | undefined;
    const asked: string[] = [];
    const engine = new ClaudeCodeEngine({
      executable: "/bin/claude",
      query: ({ options }) => {
        canUseTool = (options as { canUseTool: typeof canUseTool }).canUseTool;
        return (async function* () {
          await Promise.resolve();
          yield resultOf("resumed-turn");
        })();
      },
    });
    const callRequest = request({
      mode: "model-call",
      requestApproval: (approval) => {
        asked.push(approval.toolName);
        return Promise.resolve("allow");
      },
    });
    await drain(engine.runTurn(callRequest));
    expect(await canUseTool?.("Read", { file_path: "notes.md" })).toMatchObject({ behavior: "deny" });
    expect(asked).toEqual([]);
  });
});
