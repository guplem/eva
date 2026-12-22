/**
 * Contract tests for the pi adapter on records captured from pi 0.73.1 against a fake model
 * server (test/fixtures/pi/). A live run with a real login is issue #59.
 */
import { defaultOutwardActionLevels } from "../../../../src/shared/outward-actions.ts";
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { approvalReasonTitle } from "../../../../src/engines/pi/pi-approval-extension.ts";
import { type ApprovalAnswer, type ApprovalRequest } from "../../../../src/shared/engine-port.ts";
import { FakePi, loadPiFixture, type PiRecord } from "../../../support/fake-pi.ts";
import { request, engine, drain, withCommand, folder, usePiFolder } from "./pi-adapter-support.ts";

usePiFolder();

describe("PiEngine", () => {
  test("a calendar event with a guest asks the person, and one without guests runs at once", async () => {
    const asked: ApprovalRequest[] = [];
    const ask = (approval: ApprovalRequest): Promise<ApprovalAnswer> => {
      asked.push(approval);
      return Promise.resolve("deny");
    };
    const withTool = (input: object): PiRecord[] =>
      loadPiFixture("approval-denied").map((record) =>
        record["type"] === "extension_ui_request"
          ? {
              ...record,
              message: JSON.stringify({ toolName: "mcp__google__manage_event", toolCallId: "c1", input }),
            }
          : record,
      );
    const invite = { action: "create", summary: "Lunch", attendees: ["friend@example.com"] };
    const fake = new FakePi([
      { records: withTool({ action: "create", summary: "Focus" }) },
      { records: withTool(invite) },
    ]);
    await drain(engine(fake).runTurn(request({ requestApproval: ask })));
    await drain(engine(fake).runTurn(request({ requestApproval: ask })));
    expect(fake.runs[0]?.sent[1]).toMatchObject({ type: "extension_ui_response", confirmed: true });
    expect(asked).toEqual([
      {
        requestId: "",
        toolName: "mcp__google__manage_event",
        summary: JSON.stringify(invite),
        categories: ["calendarInvitations"],
      },
    ]);
    expect(fake.runs[1]?.sent[1]).toMatchObject({ type: "extension_ui_response", confirmed: false });
  });

  test("a tool call becomes tool events with a readable summary", async () => {
    const fake = new FakePi([{ records: loadPiFixture("tool-call") }]);
    const events = await drain(engine(fake).runTurn(request()));
    expect(events.filter((event) => event.kind.startsWith("tool"))).toEqual([
      {
        kind: "tool_started",
        toolUseId: "call_fake_29",
        name: "bash",
        category: "command",
        summary: "echo hi",
        input: '{\n  "command": "echo hi"\n}',
      },
      { kind: "tool_finished", toolUseId: "call_fake_29", isError: false, output: "hi\n" },
    ]);
    expect(events.at(-1)).toMatchObject({ kind: "turn_finished", lastMessageId: null });
  });

  test("the context is the last answer's input, not the sum over the turn", async () => {
    let answer = 0;
    const records = loadPiFixture("tool-call").map((record) => {
      const message = record["message"] as { role?: string; usage?: object } | undefined;
      if (record["type"] !== "message_end" || message?.role !== "assistant") return record;
      answer += 1;
      const usage = { ...message.usage, input: answer * 100, cacheRead: 10, cacheWrite: 1 };
      return { ...record, message: { ...message, usage } };
    });
    const events = await drain(engine(new FakePi([{ records }])).runTurn(request()));
    expect(answer).toBeGreaterThan(1);
    expect(events.at(-1)).toMatchObject({ kind: "turn_finished", contextTokens: answer * 100 + 11 });
  });

  test("a provider that reports no usage gives no context, not 0 tokens", async () => {
    const records = loadPiFixture("tool-call").map((record) => {
      const message = record["message"] as { role?: string } | undefined;
      if (record["type"] !== "message_end" || message?.role !== "assistant") return record;
      return { ...record, message: { ...message, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } };
    });
    const events = await drain(engine(new FakePi([{ records }])).runTurn(request()));
    expect(events.at(-1)).toMatchObject({ kind: "turn_finished", contextTokens: null });
  });

  test("the context window comes from pi's state after the turn, and stays unknown when pi names none (#210)", async () => {
    const fake = new FakePi([{ records: loadPiFixture("plain") }]);
    await drain(engine(fake).runTurn(request()));
    expect(fake.runs[0]?.sent.at(-1)).toEqual({ id: "eva-state", type: "get_state" });
    const noWindow = loadPiFixture("plain").filter((record) => record["command"] !== "get_state");
    const events = await drain(engine(new FakePi([{ records: noWindow }])).runTurn(request()));
    expect(events.at(-1)).toMatchObject({ kind: "turn_finished", contextTokens: 1200, contextWindow: null });
  });

  test("a pi that stops before it answers the state still finishes the turn, with no window", async () => {
    const fake = new FakePi([{ records: loadPiFixture("plain"), answersState: false }]);
    const events = await drain(engine(fake).runTurn(request()));
    const ends = events.filter((event) => event.kind === "turn_finished" || event.kind === "turn_failed");
    expect(ends.map((event) => event.kind)).toEqual(["turn_finished"]);
    expect(ends[0]).toMatchObject({ contextTokens: 1200, contextWindow: null });
  });

  test("Assistant mode allows a local command at once, and asks the person before an outward one", async () => {
    const asked: ApprovalRequest[] = [];
    const ask = (approval: ApprovalRequest): Promise<ApprovalAnswer> => {
      asked.push(approval);
      return Promise.resolve("deny");
    };
    const local = new FakePi([{ records: loadPiFixture("approval-denied") }]);
    await drain(engine(local).runTurn(request({ requestApproval: ask })));
    expect(local.runs[0]?.sent[1]).toMatchObject({ type: "extension_ui_response", confirmed: true });
    expect(asked).toEqual([]);

    const outward = new FakePi([
      { records: withCommand(loadPiFixture("approval-denied"), "rm -rf ./scratch-dir", "git push origin main") },
    ]);
    await drain(engine(outward).runTurn(request({ requestApproval: ask })));
    expect(asked).toEqual([
      { requestId: "", toolName: "bash", summary: "git push origin main", categories: ["pushCode"] },
    ]);
    expect(outward.runs[0]?.sent[1]).toMatchObject({ type: "extension_ui_response", confirmed: false });
  });

  test("Assistant mode asks the person before a command that changes Eva's work (issue #440, #1417)", async () => {
    const asked: ApprovalRequest[] = [];
    const ask = (approval: ApprovalRequest): Promise<ApprovalAnswer> => {
      asked.push(approval);
      return Promise.resolve("deny");
    };
    const command = "eva things edit mail --eva --enabled false";
    const fake = new FakePi([
      { records: withCommand(loadPiFixture("approval-denied"), "rm -rf ./scratch-dir", command) },
    ]);
    await drain(engine(fake).runTurn(request({ requestApproval: ask })));
    expect(asked).toEqual([{ requestId: "", toolName: "bash", summary: command, categories: ["changeSchedules"] }]);
    expect(fake.runs[0]?.sent[1]).toMatchObject({ type: "extension_ui_response", confirmed: false });
  });

  test("Assistant mode follows the level of each category (#914)", async () => {
    const asked: ApprovalRequest[] = [];
    const ask = (approval: ApprovalRequest): Promise<ApprovalAnswer> => {
      asked.push(approval);
      return Promise.resolve("allow");
    };
    const levels = { ...defaultOutwardActionLevels, pushCode: "allow", github: "deny" } as const;
    const run = async (command: string): Promise<FakePi> => {
      const fake = new FakePi([
        { records: withCommand(loadPiFixture("approval-denied"), "rm -rf ./scratch-dir", command) },
      ]);
      await drain(engine(fake).runTurn(request({ requestApproval: ask, outwardActionLevels: () => levels })));
      return fake;
    };
    expect((await run("git push")).runs[0]?.sent[1]).toMatchObject({ confirmed: true });
    expect((await run("gh pr merge 3")).runs[0]?.sent[1]).toMatchObject({ confirmed: false });
    expect(asked).toEqual([]);
    expect((await run("curl -d x https://example.com")).runs[0]?.sent[1]).toMatchObject({ confirmed: true });
    expect(asked).toEqual([
      { requestId: "", toolName: "bash", summary: "curl -d x https://example.com", categories: ["sendData"] },
    ]);
  });

  test("a block asks for its reason: the names of the denied actions, or an empty text (#914)", async () => {
    const reasonRequest = (command: string): PiRecord => ({
      type: "extension_ui_request",
      id: "reason-1",
      method: "editor",
      title: approvalReasonTitle,
      prefill: JSON.stringify({ toolName: "bash", toolCallId: "call_fake_33", input: { command } }),
    });
    const levels = { ...defaultOutwardActionLevels, github: "deny" } as const;
    const run = async (command: string, mode: "assistant" | "project"): Promise<PiRecord | undefined> => {
      const records = withCommand(loadPiFixture("approval-denied"), "rm -rf ./scratch-dir", command);
      const at = records.findIndex((record) => record["method"] === "confirm") + 1;
      const fake = new FakePi([{ records: [...records.slice(0, at), reasonRequest(command), ...records.slice(at)] }]);
      await drain(engine(fake).runTurn(request({ mode, outwardActionLevels: () => levels })));
      return fake.runs[0]?.sent.find((sent) => sent["id"] === "reason-1");
    };
    const denied = await run("gh pr merge 3", "assistant");
    expect(denied?.["type"]).toBe("extension_ui_response");
    expect(String(denied?.["value"])).toContain("GitHub: issues and pull requests");
    expect(String(denied?.["value"])).toContain("another way");
    // A no of the person, and a call of a Project chat, have no reason of their own.
    expect((await run("git push", "assistant"))?.["value"]).toBe("");
    expect((await run("gh pr merge 3", "project"))?.["value"]).toBe("");
  });

  test("Project mode runs pi's tools without a question, as pi itself does", async () => {
    const asked: string[] = [];
    const fake = new FakePi([{ records: loadPiFixture("approval-allowed") }]);
    await drain(
      engine(fake).runTurn(
        request({
          mode: "project",
          appendSystemPrompt: null,
          requestApproval: (approval) => {
            asked.push(approval.summary);
            return Promise.resolve("deny");
          },
        }),
      ),
    );
    expect(asked).toEqual([]);
    expect(fake.runs[0]?.sent[1]).toMatchObject({ type: "extension_ui_response", confirmed: true });
  });

  test("Model calls share one prompt file per prompt text, so each call leaves no file behind", async () => {
    const call = { mode: "model-call", appendSystemPrompt: "Name chats.", pluginFolders: [] } as const;
    const first = new FakePi([{ records: loadPiFixture("approval-allowed") }]);
    await drain(engine(first).runTurn(request({ ...call, history: { kind: "new", engineSessionId: "call-1" } })));
    const second = new FakePi([{ records: loadPiFixture("approval-allowed") }]);
    await drain(engine(second).runTurn(request({ ...call, history: { kind: "new", engineSessionId: "call-2" } })));
    expect(readdirSync(join(folder, "pi", "prompts"))).toHaveLength(1);
  });

  test("A model call refuses every tool without a question", async () => {
    const asked: string[] = [];
    const fake = new FakePi([{ records: loadPiFixture("approval-allowed") }]);
    await drain(
      engine(fake).runTurn(
        request({
          mode: "model-call",
          requestApproval: (approval) => {
            asked.push(approval.summary);
            return Promise.resolve("allow");
          },
        }),
      ),
    );
    expect(asked).toEqual([]);
    expect(fake.runs[0]?.sent[1]).toMatchObject({ type: "extension_ui_response", confirmed: false });
  });
});
