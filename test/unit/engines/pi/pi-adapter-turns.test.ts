/**
 * Contract tests for the pi adapter on records captured from pi 0.73.1 against a fake model
 * server (test/fixtures/pi/). A live run with a real login is issue #59.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { approvalTitle } from "../../../../src/engines/pi/pi-approval-extension.ts";
import { clearPiPrompts } from "../../../../src/engines/pi/pi-adapter.ts";
import { buildPiArguments } from "../../../../src/engines/pi/pi-arguments.ts";
import { mcpExtensionSource, mcpServersFileVariable } from "../../../../src/engines/pi/pi-mcp-extension.ts";
import { lostHistoryPreamble, type TurnRequest } from "../../../../src/shared/engine-port.ts";
import { FakePi, loadPiFixture } from "../../../support/fake-pi.ts";
import { request, engine, drain, folder, sessions, usePiFolder } from "./pi-adapter-support.ts";

usePiFolder();

/** A session file as pi writes it: a header, then entries chained by parentId. */
function sessionFile(id: string, entries: { id: string; role: string }[]): void {
  mkdirSync(sessions, { recursive: true });
  const lines: object[] = [{ type: "session", version: 3, id: "header", cwd: "/demo-vault" }];
  let parentId: string | null = null;
  for (const entry of entries) {
    lines.push({ type: "message", id: entry.id, parentId, message: { role: entry.role } });
    parentId = entry.id;
  }
  writeFileSync(join(sessions, `${id}.jsonl`), lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
}

function writesSession(id: string, entries: { id: string; role: string }[]): () => void {
  return () => {
    sessionFile(id, entries);
  };
}

describe("buildPiArguments", () => {
  const inputs = {
    sessionFile: "/eva/pi/sessions/session-1.jsonl",
    sessionsFolder: "/eva/pi/sessions",
    extensionFile: "/eva/pi/eva-approval-extension.ts",
    shellWrapExtensionFile: null,
    mcpExtensionFile: null,
    contextExtensionFile: null,
    questionExtensionFile: null,
    subagentExtensionFile: null,
    promptFile: "/eva/pi/prompts/session-1.md",
    model: null,
  };
  const base = [
    "--mode",
    "rpc",
    "--session",
    "/eva/pi/sessions/session-1.jsonl",
    "--session-dir",
    "/eva/pi/sessions",
    "--offline",
    "-e",
    "/eva/pi/eva-approval-extension.ts",
  ];

  test("Assistant mode: Eva's prompt and skills, and no extension but Eva's", () => {
    expect(buildPiArguments(request(), inputs)).toEqual([
      ...base,
      "--no-extensions",
      "--append-system-prompt",
      "/eva/pi/prompts/session-1.md",
      "--skill",
      join("/demo-vault/.eva", "skills"),
    ]);
  });

  test("Project mode with no project folder is pi as a manual session; an untrusted clone loses its extensions", () => {
    const project = request({ mode: "project", appendSystemPrompt: null, pluginFolders: [] });
    expect(buildPiArguments(project, { ...inputs, promptFile: null })).toEqual(base);
    expect(buildPiArguments({ ...project, trusted: false }, { ...inputs, promptFile: null })).toEqual([
      ...base,
      "--no-extensions",
    ]);
  });

  test("a Project chat also loads Eva's filter of the instruction files above the project (#702)", () => {
    const project = request({ mode: "project", appendSystemPrompt: null, pluginFolders: [] });
    const filter = "/eva/pi/eva-context-extension.ts";
    expect(buildPiArguments(project, { ...inputs, promptFile: null, contextExtensionFile: filter })).toEqual([
      ...base,
      "-e",
      filter,
    ]);
    // `--no-extensions` keeps each extension loaded with `-e`, so an untrusted clone keeps the filter.
    expect(
      buildPiArguments({ ...project, trusted: false }, { ...inputs, promptFile: null, contextExtensionFile: filter }),
    ).toEqual([...base, "-e", filter, "--no-extensions"]);
  });

  test("the shell wrap loads right after the approval extension, also where the folder's own are off (#759)", () => {
    const project = request({ mode: "project", appendSystemPrompt: null, pluginFolders: [], trusted: false });
    const wrap = "/eva/pi/eva-shell-wrap-extension.ts";
    const filter = "/eva/pi/eva-context-extension.ts";
    expect(
      buildPiArguments(project, {
        ...inputs,
        promptFile: null,
        contextExtensionFile: filter,
        shellWrapExtensionFile: wrap,
      }),
    ).toEqual([...base, "-e", wrap, "-e", filter, "--no-extensions"]);
    const bridge = "/eva/pi/eva-mcp-extension.ts";
    expect(buildPiArguments(request(), { ...inputs, mcpExtensionFile: bridge, shellWrapExtensionFile: wrap })).toEqual([
      ...base,
      "-e",
      wrap,
      "-e",
      bridge,
      "--no-extensions",
      "--append-system-prompt",
      "/eva/pi/prompts/session-1.md",
      "--skill",
      join("/demo-vault/.eva", "skills"),
    ]);
  });

  test("a specialist chat loads none of its folder's extensions, and keeps Eva's filter (#703)", () => {
    const specialist = request({ mode: "project", appendSystemPrompt: null, pluginFolders: [], folderHooks: false });
    const filter = "/eva/pi/eva-context-extension.ts";
    expect(buildPiArguments(specialist, { ...inputs, promptFile: null, contextExtensionFile: filter })).toEqual([
      ...base,
      "-e",
      filter,
      "--no-extensions",
    ]);
  });

  test("a turn with MCP servers also loads Eva's MCP bridge", () => {
    expect(buildPiArguments(request(), { ...inputs, mcpExtensionFile: "/eva/pi/eva-mcp-extension.ts" })).toEqual([
      ...base,
      "-e",
      "/eva/pi/eva-mcp-extension.ts",
      "--no-extensions",
      "--append-system-prompt",
      "/eva/pi/prompts/session-1.md",
      "--skill",
      join("/demo-vault/.eva", "skills"),
    ]);
  });

  test("A model call: the caller's prompt alone, with no tools, skills, templates or context files", () => {
    const call = request({ mode: "model-call", appendSystemPrompt: "Name chats.", pluginFolders: [], trusted: false });
    // No session file: a model call is never continued, and its text must not stay on disk.
    expect(buildPiArguments(call, inputs)).toEqual([
      "--mode",
      "rpc",
      "--no-session",
      "--offline",
      "-e",
      "/eva/pi/eva-approval-extension.ts",
      "--no-extensions",
      "--no-tools",
      "--no-skills",
      "--no-prompt-templates",
      "--no-context-files",
      "--system-prompt",
      "/eva/pi/prompts/session-1.md",
    ]);
  });

  test("a configured model is passed through", () => {
    const project = request({ mode: "project", appendSystemPrompt: null });
    expect(buildPiArguments(project, { ...inputs, promptFile: null, model: "openai/gpt-5" })).toEqual([
      ...base,
      "--model",
      "openai/gpt-5",
    ]);
  });

  test("the chat's effort becomes pi's thinking level, and Max is pi's highest level (#419)", () => {
    const project = request({ mode: "project", appendSystemPrompt: null, effort: "medium" });
    const projectInputs = { ...inputs, promptFile: null };
    expect(buildPiArguments(project, projectInputs)).toEqual([...base, "--thinking", "medium"]);
    expect(buildPiArguments({ ...project, effort: "max" }, projectInputs)).toEqual([...base, "--thinking", "xhigh"]);
  });
});

describe("PiEngine", () => {
  test("a plain turn: the answer, the summed usage and cost, and the entry id of the answer", async () => {
    const fake = new FakePi([
      {
        records: loadPiFixture("plain"),
        onClose: writesSession("session-1", [
          { id: "u1", role: "user" },
          { id: "a1", role: "assistant" },
        ]),
      },
    ]);
    const events = await drain(engine(fake).runTurn(request({ prompt: "plain hello" })));
    expect(events.find((event) => event.kind === "text")).toMatchObject({ messageId: "session-1:1" });
    expect(events.at(-1)).toMatchObject({
      kind: "turn_finished",
      engineSessionId: "session-1",
      lastMessageId: "a1",
      usage: { inputTokens: 1000, outputTokens: 20, cacheReadTokens: 200, cacheWriteTokens: 0 },
      contextTokens: 1200,
      contextWindow: 128000,
      model: "fake-model",
    });
    expect((events.at(-1) as { costUsd: number }).costUsd).toBeGreaterThan(0);
    const run = fake.runs[0];
    if (run === undefined) throw new Error("pi never started");
    expect(run.sent[0]).toEqual({ id: "eva-prompt", type: "prompt", message: "plain hello" });
    expect(run.command[0]).toBe("pi");
    expect(run.cwd).toBe("/demo-vault");
    expect(run.environment).toEqual({ PATH: "/bin" });
  });

  test("each streamed piece of the answer comes as a text_delta before the whole text (issue 117)", async () => {
    const fake = new FakePi([{ records: loadPiFixture("plain") }]);
    const events = await drain(engine(fake).runTurn(request()));
    const textAt = events.findIndex((event) => event.kind === "text");
    const pieces = events.slice(0, textAt).filter((event) => event.kind === "text_delta");
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.map((event) => event.text).join("")).toBe((events[textAt] as { text: string }).text);
    // Only the first piece after the block start starts the block.
    expect(pieces.map((event) => event.startsBlock)).toEqual([true, ...pieces.slice(1).map(() => undefined)]);
  });

  test("the chat's tier picks the pi model, and a tier with no model leaves pi's own (lesson 41, #550)", async () => {
    const fake = new FakePi([{ records: loadPiFixture("plain") }, { records: loadPiFixture("plain") }]);
    const models = { opus: "openai/gpt-5", sonnet: null, haiku: null };
    await drain(engine(fake, { models }).runTurn(request({ model: "opus" })));
    await drain(engine(fake, { models }).runTurn(request({ model: "sonnet" })));
    expect(fake.runs.map((run) => run.command.includes("--model"))).toEqual([true, false]);
    expect(fake.runs[0]?.command[fake.runs[0].command.indexOf("--model") + 1]).toBe("openai/gpt-5");
  });

  test("a change to a tier with no pi model tells the person, because pi keeps the chat's last model (#552)", async () => {
    const fake = new FakePi([
      { records: loadPiFixture("plain") },
      { records: loadPiFixture("plain") },
      { records: loadPiFixture("plain") },
    ]);
    const models = { opus: "openai/gpt-5", sonnet: null, haiku: "openai/gpt-5-mini" };
    const notices = async (overrides: Partial<TurnRequest>): Promise<string[]> =>
      (await drain(engine(fake, { models }).runTurn(request(overrides)))).flatMap((event) =>
        event.kind === "notice" ? [event.text] : [],
      );
    expect(await notices({ model: "sonnet", previousModel: "opus" })).toEqual([
      "pi has no model for the Balanced tier, so this answer can come from the chat's last model. " +
        "Choose a pi model for Balanced in Settings, under Engines, pi.",
    ]);
    // No change, or a change to a tier with its own model: pi runs what the person chose.
    expect(await notices({ model: "sonnet", previousModel: "sonnet" })).toEqual([]);
    expect(await notices({ model: "haiku", previousModel: "opus" })).toEqual([]);
  });

  test("Eva writes her extension, and keeps it when nothing changed", async () => {
    const fake = new FakePi([{ records: loadPiFixture("plain") }, { records: loadPiFixture("plain") }]);
    await drain(engine(fake).runTurn(request()));
    await drain(engine(fake).runTurn(request()));
    expect(readFileSync(join(folder, "pi", "eva-approval-extension.ts"), "utf8")).toContain(approvalTitle);
  });

  test("each turn gets its own prompt file, which goes when the turn ends (#1464)", async () => {
    const files: string[] = [];
    const texts: string[] = [];
    const script = {
      records: loadPiFixture("plain"),
      onClose: (run: { readonly command: readonly string[] }): void => {
        const file = run.command[run.command.indexOf("--append-system-prompt") + 1] ?? "";
        files.push(file);
        texts.push(readFileSync(file, "utf8"));
      },
    };
    const fake = new FakePi([script, script]);
    await drain(engine(fake).runTurn(request()));
    await drain(engine(fake).runTurn(request()));
    expect(texts).toEqual(["You are Eva.", "You are Eva."]);
    // A stopped turn that still closes must not delete the file of the next one.
    expect(new Set(files).size).toBe(2);
    expect(readdirSync(join(folder, "pi", "prompts"))).toEqual([]);
  });

  test("a pi that cannot start leaves no prompt file (#1464)", async () => {
    const events = await drain(engine(new FakePi([])).runTurn(request()));
    expect(events.at(-1)?.kind).toBe("turn_failed");
    expect(readdirSync(join(folder, "pi", "prompts"))).toEqual([]);
  });

  test("a start of Eva deletes the prompt files that an earlier run left (#1464)", () => {
    const work = join(folder, "pi");
    clearPiPrompts(work);
    mkdirSync(join(work, "prompts"), { recursive: true });
    writeFileSync(join(work, "prompts", "session-1.md"), "You are Eva.");
    clearPiPrompts(work);
    expect(existsSync(join(work, "prompts"))).toBe(false);
  });

  test("a turn with MCP servers gets its specs in a file that Eva deletes after the turn", async () => {
    const google = { command: "uvx", args: ["workspace-mcp==2.1.0"], environment: { PATH: "/bin", SECRET: "s" } };
    let specs = "";
    let written: unknown = null;
    const fake = new FakePi([
      {
        records: loadPiFixture("plain"),
        onClose: (run) => {
          specs = run.environment[mcpServersFileVariable] ?? "";
          written = JSON.parse(readFileSync(specs, "utf8")) as unknown;
        },
      },
      { records: loadPiFixture("plain") },
    ]);
    await drain(engine(fake).runTurn(request({ mcpServers: { google } })));
    await drain(engine(fake).runTurn(request()));
    const bridge = join(folder, "pi", "eva-mcp-extension.ts");
    expect(fake.runs[0]?.command).toContain(bridge);
    expect(fake.runs[0]?.environment).toEqual({ PATH: "/bin", [mcpServersFileVariable]: specs });
    expect(specs.startsWith(join(folder, "pi", "mcp-servers", "session-1-"))).toBe(true);
    expect(written).toEqual({ google });
    expect(existsSync(specs)).toBe(false);
    expect(readFileSync(bridge, "utf8")).toBe(mcpExtensionSource);
    expect(fake.runs[1]?.command).not.toContain(bridge);
    expect(fake.runs[1]?.environment).toEqual({ PATH: "/bin" });
  });
});

describe("PiEngine", () => {
  test("continue runs on the same session file; a lost file says so first (lesson 46)", async () => {
    sessionFile("session-1", [
      { id: "u1", role: "user" },
      { id: "a1", role: "assistant" },
    ]);
    const fake = new FakePi([{ records: loadPiFixture("continue-same-process") }, { records: loadPiFixture("plain") }]);
    const kept = await drain(
      engine(fake).runTurn(request({ history: { kind: "continue", engineSessionId: "session-1" } })),
    );
    expect(kept.find((event) => event.kind !== "text_delta")?.kind).toBe("text");
    expect(fake.runs[0]?.command).toContain(join(sessions, "session-1.jsonl"));
    const lost = await drain(engine(fake).runTurn(request({ history: { kind: "continue", engineSessionId: "gone" } })));
    expect(lost[0]).toEqual({ kind: "history_lost" });
    // The model is told, as in a Claude Code chat, so it does not answer as if it knew the earlier part (#815).
    expect(fake.runs[1]?.sent[0]).toMatchObject({ type: "prompt", message: `${lostHistoryPreamble}Hello` });
    expect(fake.runs[0]?.sent[0]).toMatchObject({ type: "prompt", message: "Hello" });
  });

  test("a fork writes a branch file up to the chosen answer, and the turn runs on it", async () => {
    sessionFile("session-1", [
      { id: "u1", role: "user" },
      { id: "a1", role: "assistant" },
      { id: "u2", role: "user" },
      { id: "a2", role: "assistant" },
    ]);
    const fake = new FakePi([{ records: loadPiFixture("fork-manual-file") }]);
    const events = await drain(
      engine(fake).runTurn(request({ history: { kind: "fork", fromEngineSessionId: "session-1", atMessageId: "a1" } })),
    );
    const branch = readFileSync(join(sessions, "fork-1.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { type: string; id: string; parentSession?: string });
    expect(branch.map((entry) => entry.id).slice(1)).toEqual(["u1", "a1"]);
    expect(branch[0]?.type).toBe("session");
    expect(branch[0]?.parentSession).toBe(join(sessions, "session-1.jsonl"));
    expect(fake.runs[0]?.command).toContain(join(sessions, "fork-1.jsonl"));
    expect(events.at(-1)).toMatchObject({ kind: "turn_finished", engineSessionId: "fork-1" });
  });

  test("a fork from a lost answer says so, then runs as a new conversation", async () => {
    const fake = new FakePi([{ records: loadPiFixture("plain") }]);
    const events = await drain(
      engine(fake).runTurn(request({ history: { kind: "fork", fromEngineSessionId: "gone", atMessageId: "a1" } })),
    );
    expect(events[0]).toEqual({ kind: "history_lost" });
    expect(existsSync(join(sessions, "fork-1.jsonl"))).toBe(false);
  });
});
