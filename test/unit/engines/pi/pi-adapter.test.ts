/**
 * Contract tests for the pi adapter on records captured from pi 0.73.1 against a fake model
 * server (test/fixtures/pi/). A live run with a real login is issue #59.
 */
import { isInside } from "../../../../src/shared/path-area.ts";
import { wallTemporaryKey } from "../../../../src/shared/sandboxed-command.ts";
import { chatTemporaryFolder } from "../../../../src/shared/shell-wall-settings.ts";
import {
  defaultOutwardActionLevels,
  outwardActionCategories,
  type OutwardActionLevels,
} from "../../../../src/shared/outward-actions.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  approvalExtensionSource,
  approvalReasonTitle,
  approvalTitle,
} from "../../../../src/engines/pi/pi-approval-extension.ts";
import {
  backgroundResultsPreamble,
  backgroundStartedNote,
  buildPiArguments,
  PiEngine,
  Slots,
  subagentPreamble,
} from "../../../../src/engines/pi/pi-adapter.ts";
import type { PiProcess } from "../../../../src/engines/pi/pi-process.ts";
import evaSubagents, {
  subagentTitle as subagentToolTitle,
  type SubagentContext,
  type SubagentPi,
} from "../../../../src/engines/pi/pi-subagent-tool.ts";
import { subagentExtensionSource, subagentTitle } from "../../../../src/engines/pi/pi-subagent-extension.ts";
import evaQuestions, {
  noAnswer,
  questionTitle as questionToolTitle,
  type QuestionContext,
  type QuestionPi,
} from "../../../../src/engines/pi/pi-question-tool.ts";
import { questionExtensionSource, questionTitle } from "../../../../src/engines/pi/pi-question-extension.ts";
import { askInTextMessage } from "../../../../src/shared/questions.ts";
import {
  contextExtensionSource,
  contextNoticePrefix,
  projectFolderVariable,
} from "../../../../src/engines/pi/pi-context-extension.ts";
import {
  mcpExtensionSource,
  mcpNoticePrefix,
  mcpServersFileVariable,
} from "../../../../src/engines/pi/pi-mcp-extension.ts";
import type { PiProcessStarter } from "../../../../src/engines/pi/pi-process.ts";
import { shellWallVariable, shellWrapExtensionSource } from "../../../../src/engines/pi/pi-shell-wrap-extension.ts";
import {
  lostHistoryPreamble,
  type ApprovalAnswer,
  type ApprovalRequest,
  type TurnRequest,
} from "../../../../src/shared/engine-port.ts";
import type { EngineEventPayload } from "../../../../src/shared/events.ts";
import { deafPi, FakePi, loadPiFixture, type PiRecord } from "../../../support/fake-pi.ts";

let folder: string;
let sessions: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-pi-"));
  sessions = join(folder, "pi", "sessions");
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function request(overrides: Partial<TurnRequest> = {}): TurnRequest {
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

function engine(fake: FakePi, overrides: Partial<ConstructorParameters<typeof PiEngine>[0]> = {}): PiEngine {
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

async function drain(events: AsyncIterable<EngineEventPayload>): Promise<EngineEventPayload[]> {
  const all: EngineEventPayload[] = [];
  for await (const event of events) all.push(event);
  return all;
}

function withCommand(records: readonly PiRecord[], from: string, to: string): PiRecord[] {
  return records.map((record) => JSON.parse(JSON.stringify(record).replaceAll(from, to)) as PiRecord);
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

  test("Eva writes her extension and the turn's prompt file, and keeps them when nothing changed", async () => {
    const fake = new FakePi([{ records: loadPiFixture("plain") }, { records: loadPiFixture("plain") }]);
    await drain(engine(fake).runTurn(request()));
    await drain(engine(fake).runTurn(request()));
    expect(readFileSync(join(folder, "pi", "eva-approval-extension.ts"), "utf8")).toContain(approvalTitle);
    expect(readFileSync(join(folder, "pi", "prompts", "session-1.md"), "utf8")).toBe("You are Eva.");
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

  describe("the shell sandbox of a Project chat (#759)", () => {
    const area = "/vault/Projects/example-app/repos/clone-0";
    const shellSandbox = { command: ["/opt/eva/bin/eva"], seccompFile: "/eva/bin/apply-seccomp" };
    const walled = (wall: Partial<NonNullable<TurnRequest["fileWall"]>> = {}): TurnRequest =>
      request({
        mode: "project",
        appendSystemPrompt: null,
        pluginFolders: [],
        startFolder: area,
        projectFolder: "/vault/Projects/example-app",
        environment: { PATH: "/bin", PI_CODING_AGENT_DIR: "/eva/engines/pi-agent" },
        fileWall: {
          area,
          closed: ["/vault", "/eva"],
          readable: ["/eva/bin"],
          socketFilter: true,
          shellSandbox: true,
          ...wall,
        },
      });

    test("wraps each bash command through a wall file that lives as long as the turn", async () => {
      let variable = "";
      let config: unknown = null;
      const fake = new FakePi([
        {
          records: loadPiFixture("plain"),
          onClose: (run) => {
            variable = run.environment[shellWallVariable] ?? "";
            const value = JSON.parse(variable) as { wallFile: string };
            config = JSON.parse(readFileSync(value.wallFile, "utf8")) as unknown;
          },
        },
      ]);
      await drain(engine(fake, { shellSandbox }).runTurn(walled()));
      const wrap = join(folder, "pi", "eva-shell-wrap-extension.ts");
      const command = fake.runs[0]?.command ?? [];
      // Right after the approval extension, so a call that it blocks is never wrapped.
      expect(command.slice(command.indexOf(join(folder, "pi", "eva-approval-extension.ts")) + 1).slice(0, 2)).toEqual([
        "-e",
        wrap,
      ]);
      expect(readFileSync(wrap, "utf8")).toBe(shellWrapExtensionSource);
      const value = JSON.parse(variable) as { command: string[]; wallFile: string };
      expect(value.command).toEqual(["/opt/eva/bin/eva"]);
      expect(value.wallFile.startsWith(join(folder, "pi", "shell-walls", "session-1-"))).toBe(true);
      expect(config).toMatchObject({
        filesystem: {
          denyRead: ["/vault", "/eva"],
          allowRead: [area, "/eva/bin", join("/eva/engines/pi-agent", "bin")],
          denyWrite: [join(area, ".pi")],
        },
        seccomp: { applyPath: "/eva/bin/apply-seccomp" },
      });
      expect(existsSync(value.wallFile)).toBe(false);
    });

    test("gives the package cache variables only to the sandboxed commands, not to pi (#1149)", async () => {
      const seen: { config: { environment?: Record<string, string>; filesystem: { allowWrite: string[] } } | null } = {
        config: null,
      };
      const fake = new FakePi([
        {
          records: loadPiFixture("plain"),
          onClose: (run) => {
            const value = JSON.parse(run.environment[shellWallVariable] ?? "") as { wallFile: string };
            seen.config = JSON.parse(readFileSync(value.wallFile, "utf8")) as typeof seen.config;
          },
        },
      ]);
      const cacheRoot = join(folder, "tool-caches");
      await drain(engine(fake, { shellSandbox }).runTurn(walled({ cacheRoot })));
      // pi and the MCP servers that it starts run outside the sandbox.
      expect(fake.runs[0]?.environment["UV_CACHE_DIR"]).toBeUndefined();
      expect(fake.runs[0]?.environment["npm_config_cache"]).toBeUndefined();
      const uv = seen.config?.environment?.["UV_CACHE_DIR"] ?? "";
      expect(isInside(cacheRoot, uv) && uv !== cacheRoot).toBe(true);
      expect(seen.config?.filesystem.allowWrite).toContain(dirname(uv));
      expect(existsSync(dirname(uv))).toBe(true);
    });

    test.skipIf(process.platform === "win32")(
      "names the chat's own temporary folder, where each command's goes, in the wall file (#1156)",
      async () => {
        const seen: { config: Record<string, unknown> & { filesystem?: { allowWrite: string[] } } } = { config: {} };
        const fake = new FakePi([
          {
            records: loadPiFixture("plain"),
            onClose: (run) => {
              const value = JSON.parse(run.environment[shellWallVariable] ?? "") as { wallFile: string };
              seen.config = JSON.parse(readFileSync(value.wallFile, "utf8")) as typeof seen.config;
            },
          },
        ]);
        const temporaryRoot = join(folder, "eva-temporary");
        await drain(engine(fake, { shellSandbox }).runTurn(walled({ temporaryRoot })));
        const own = seen.config[wallTemporaryKey];
        expect(own).toBe(chatTemporaryFolder({ area, closed: [], readable: [], socketFilter: true, temporaryRoot }));
        expect(existsSync(String(own))).toBe(true);
        expect(seen.config.filesystem?.allowWrite).toContain(String(own));
      },
    );

    test("wraps nothing where the start check found no sandbox, in an Assistant chat, or with no wrapper", async () => {
      const turns: [TurnRequest, typeof shellSandbox | undefined][] = [
        [walled({ shellSandbox: false }), shellSandbox],
        [{ ...walled(), fileWall: { area, closed: ["/vault"], readable: [], socketFilter: true } }, shellSandbox],
        [request(), shellSandbox],
        [walled(), undefined],
      ];
      for (const [turn, option] of turns) {
        const fake = new FakePi([{ records: loadPiFixture("plain") }]);
        await drain(engine(fake, option === undefined ? {} : { shellSandbox: option }).runTurn(turn));
        expect(fake.runs[0]?.command.some((part) => part.endsWith("eva-shell-wrap-extension.ts"))).toBe(false);
        expect(fake.runs[0]?.environment[shellWallVariable]).toBeUndefined();
      }
    });

    test("Eva removes no placeholder from the chat's folder: it can belong to a command that still runs", async () => {
      const chat = join(folder, "clone-0");
      mkdirSync(chat, { recursive: true });
      // A placeholder that another chat's command holds: without it, that command could write `.bashrc`.
      const fake = new FakePi([
        {
          records: loadPiFixture("plain"),
          onClose: () => {
            writeFileSync(join(chat, ".bashrc"), "");
            mkdirSync(join(chat, ".vscode"));
          },
        },
      ]);
      await drain(engine(fake, { shellSandbox }).runTurn({ ...walled({ area: chat }), startFolder: chat }));
      expect(readdirSync(chat).sort()).toEqual([".bashrc", ".vscode"]);
    });

    test("pi never gets the Claude login, which each shell command would see (#759)", async () => {
      const fake = new FakePi([{ records: loadPiFixture("plain") }, { records: loadPiFixture("plain") }]);
      const withToken = { PATH: "/bin", PI_CODING_AGENT_DIR: "/eva/engines/pi-agent", CLAUDE_CODE_OAUTH_TOKEN: "t" };
      await drain(engine(fake, { shellSandbox }).runTurn({ ...walled(), environment: withToken }));
      await drain(engine(fake, { shellSandbox }).runTurn(request({ environment: withToken })));
      for (const run of fake.runs) expect(run.environment["CLAUDE_CODE_OAUTH_TOKEN"]).toBeUndefined();
    });

    test("pi never gets the key or the URL of a Claude Code provider (#1215)", async () => {
      const fake = new FakePi([{ records: loadPiFixture("plain") }]);
      const withProvider = {
        PATH: "/bin",
        ANTHROPIC_BASE_URL: "https://api.example.com/anthropic",
        ANTHROPIC_AUTH_TOKEN: "sk-example",
        ANTHROPIC_API_KEY: "",
        CLAUDE_CODE_SUBAGENT_MODEL: "example-small",
        ANTHROPIC_DEFAULT_OPUS_MODEL: "example-large",
      };
      await drain(engine(fake, { shellSandbox }).runTurn(request({ environment: withProvider })));
      expect(fake.runs[0]?.environment).not.toHaveProperty("ANTHROPIC_AUTH_TOKEN");
      expect(fake.runs[0]?.environment).not.toHaveProperty("ANTHROPIC_BASE_URL");
      expect(fake.runs[0]?.environment).not.toHaveProperty("ANTHROPIC_DEFAULT_OPUS_MODEL");
      expect(fake.runs[0]?.environment).not.toHaveProperty("ANTHROPIC_API_KEY");
      expect(fake.runs[0]?.environment).not.toHaveProperty("CLAUDE_CODE_SUBAGENT_MODEL");
    });

    test("a pi that cannot start leaves no wall file", async () => {
      const failing: PiProcessStarter = () => {
        throw new Error("no pi");
      };
      const events = await drain(engine(new FakePi([]), { shellSandbox, start: failing }).runTurn(walled()));
      expect(events.at(-1)).toMatchObject({ kind: "turn_failed" });
      expect(readdirSync(join(folder, "pi", "shell-walls"))).toEqual([]);
    });

    test("a wall file that Eva cannot write fails the turn, and runs no command with no wall", async () => {
      // A file where the folder of the wall files should be.
      mkdirSync(join(folder, "pi"), { recursive: true });
      writeFileSync(join(folder, "pi", "shell-walls"), "");
      const fake = new FakePi([{ records: loadPiFixture("plain") }]);
      const events = await drain(engine(fake, { shellSandbox }).runTurn(walled()));
      expect(fake.runs).toEqual([]);
      expect(events.at(-1)).toMatchObject({ kind: "turn_failed" });
    });
  });

  test("a Project chat gives the filter its project folder, and shows the filter's problem in the chat", async () => {
    const problem = {
      type: "extension_ui_request",
      id: "notice-1",
      method: "notify",
      message: `${contextNoticePrefix}Eva could not check which instruction files pi loaded.`,
      notifyType: "error",
    };
    const fake = new FakePi([{ records: [problem, ...loadPiFixture("plain")] }, { records: loadPiFixture("plain") }]);
    const project = request({
      mode: "project",
      appendSystemPrompt: null,
      pluginFolders: [],
      startFolder: "/vault/Projects/example-app/repos/clone-0",
      projectFolder: "/vault/Projects/example-app",
    });
    const events = await drain(engine(fake).runTurn(project));
    await drain(engine(fake).runTurn(request()));
    const filter = join(folder, "pi", "eva-context-extension.ts");
    expect(fake.runs[0]?.command).toContain(filter);
    expect(fake.runs[0]?.environment).toEqual({ PATH: "/bin", [projectFolderVariable]: "/vault/Projects/example-app" });
    expect(readFileSync(filter, "utf8")).toBe(contextExtensionSource);
    expect(events).toContainEqual({ kind: "notice", text: "Eva could not check which instruction files pi loaded." });
    // An Assistant chat has no project folder, so it gets no filter.
    expect(fake.runs[1]?.command).not.toContain(filter);
    expect(fake.runs[1]?.environment).toEqual({ PATH: "/bin" });
  });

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

  test("a dialog from another extension is cancelled, and a notice needs no answer", async () => {
    const records = loadPiFixture("approval-allowed").map((record) =>
      record["type"] === "extension_ui_request" ? { ...record, method: "select", title: "Pick one" } : record,
    );
    records.splice(1, 0, { type: "extension_ui_request", id: "n1", method: "notify", message: "hi" });
    const fake = new FakePi([{ records }]);
    const events = await drain(engine(fake).runTurn(request()));
    const answers = fake.runs[0]?.sent.filter((record) => record["type"] === "extension_ui_response");
    expect(answers).toEqual([{ type: "extension_ui_response", id: expect.any(String) as string, cancelled: true }]);
    // Only the MCP bridge's own lines reach the person.
    expect(events.map((event) => event.kind)).not.toContain("notice");
  });

  test("a problem line of the MCP bridge becomes a notice, and the turn goes on", async () => {
    const records = loadPiFixture("plain");
    const line = 'Eva could not start the MCP server "google": spawn uvx ENOENT';
    records.splice(1, 0, {
      type: "extension_ui_request",
      id: "n1",
      method: "notify",
      message: `${mcpNoticePrefix}${line}`,
      notifyType: "error",
    });
    const fake = new FakePi([{ records }]);
    const events = await drain(engine(fake).runTurn(request()));
    expect(events[0]).toEqual({ kind: "notice", text: line });
    expect(events.at(-1)?.kind).toBe("turn_finished");
    expect(fake.runs[0]?.sent.filter((record) => record["type"] === "extension_ui_response")).toEqual([]);
  });

  test("a broken approval message is read as an unknown local tool", async () => {
    const records = loadPiFixture("approval-allowed").map((record) =>
      record["type"] === "extension_ui_request" ? { ...record, message: "not json" } : record,
    );
    const fake = new FakePi([{ records }]);
    await drain(engine(fake).runTurn(request()));
    expect(fake.runs[0]?.sent[1]).toMatchObject({ type: "extension_ui_response", confirmed: true });
  });

  test("a retried 500 that fails again ends the turn once, with pi's error (lesson 47)", async () => {
    const fake = new FakePi([{ records: loadPiFixture("error-500") }]);
    const events = await drain(engine(fake).runTurn(request()));
    const ends = events.filter((event) => event.kind === "turn_finished" || event.kind === "turn_failed");
    expect(ends).toEqual([{ kind: "turn_failed", reason: "500 fake upstream exploded" }]);
    expect(fake.runs[0]?.sent.filter((record) => record["type"] === "get_state")).toHaveLength(2);
  });

  test("a 401 is not retried and fails the turn", async () => {
    const ready = { records: [{ status: "ready", provider: "fake", authType: "api_key" }], oneShot: true };
    const fake = new FakePi([{ records: loadPiFixture("error-401") }, ready]);
    const events = await drain(engine(fake).runTurn(request()));
    expect(events.at(-1)).toMatchObject({ kind: "turn_failed", reason: expect.stringContaining("401") as string });
    expect(events.at(-1)).not.toHaveProperty("loginExpired");
  });

  test("a failed turn whose provider has no working login says so, as a Claude Code chat does (#815)", async () => {
    const missing = {
      records: [{ status: "not_ready", provider: "fake", reason: "credentials_not_configured" }],
      oneShot: true,
    };
    const fake = new FakePi([{ records: loadPiFixture("error-401") }, missing]);
    const events = await drain(
      engine(fake).runTurn(request({ environment: { PI_CODING_AGENT_DIR: "/eva/pi-agent" } })),
    );
    expect(events.at(-1)).toEqual({
      kind: "turn_failed",
      reason: 'The pi login of "fake" expired or is missing. Log in again in Settings, AI engines, pi.',
      loginExpired: true,
    });
    expect(fake.runs[1]?.command).toEqual(["pi", "auth", "check", "--provider", "fake", "--json"]);
    expect(fake.runs[1]?.environment).toEqual({ PI_CODING_AGENT_DIR: "/eva/pi-agent" });
  });

  test("a pi that dies with no answer checks the login of the tier's model", async () => {
    const missing = {
      records: [{ status: "not_ready", provider: "openai", reason: "credentials_not_configured" }],
      oneShot: true,
    };
    const fake = new FakePi([
      { records: [{ type: "agent_start" }], stderr: "No API key for provider openai\n" },
      missing,
    ]);
    const events = await drain(
      engine(fake, { models: { opus: "openai/gpt-5", sonnet: null, haiku: null } }).runTurn(request()),
    );
    expect(fake.runs[1]?.command).toEqual(["pi", "auth", "check", "--model", "openai/gpt-5", "--json"]);
    expect(events.at(-1)).toMatchObject({ loginExpired: true });
  });

  test("a good turn and a failed model call run no check", async () => {
    const good = new FakePi([{ records: loadPiFixture("plain") }]);
    await drain(engine(good).runTurn(request()));
    expect(good.runs).toHaveLength(1);
    const call = new FakePi([{ records: loadPiFixture("error-401") }]);
    await drain(engine(call).runTurn(request({ mode: "model-call" })));
    expect(call.runs).toHaveLength(1);
  });

  test("a check that never answers counts as a working login, and pi gets time to close", async () => {
    const stuck = deafPi();
    let runs = 0;
    const fake = new FakePi([{ records: loadPiFixture("error-401") }]);
    const start: PiProcessStarter = (command, options) => {
      runs += 1;
      return runs === 1 ? fake.start(command, options) : stuck.start(command, options);
    };
    const events = await drain(engine(fake, { start, loginCheckMs: 20, closeTimeoutMs: 7 }).runTurn(request()));
    expect(events.at(-1)).toMatchObject({ kind: "turn_failed", reason: expect.stringContaining("401") as string });
    expect(stuck.closeTimeouts).toEqual([7]);
  });

  test("a stopped turn, or a provider that pi does not know, checks nothing more", async () => {
    const unknown = {
      records: [{ status: "not_ready", provider: "fake", reason: "provider_not_found" }],
      oneShot: true,
    };
    const fake = new FakePi([{ records: loadPiFixture("error-401") }, unknown]);
    expect((await drain(engine(fake).runTurn(request()))).at(-1)).not.toHaveProperty("loginExpired");
    const aborted = new FakePi([{ records: loadPiFixture("abort") }]);
    const controller = new AbortController();
    controller.abort();
    await drain(engine(aborted).runTurn(request({ signal: controller.signal })));
    expect(aborted.runs).toHaveLength(1);
  });

  test("a stop sends abort to pi, and the aborted answer fails the turn", async () => {
    const controller = new AbortController();
    const fake = new FakePi([{ records: loadPiFixture("abort") }]);
    const events: EngineEventPayload[] = [];
    for await (const event of engine(fake).runTurn(request({ signal: controller.signal }))) {
      events.push(event);
      controller.abort();
    }
    expect(fake.runs[0]?.sent).toContainEqual({ type: "abort" });
    expect(events.at(-1)).toEqual({ kind: "turn_failed", reason: "The turn was stopped." });
  });

  test("a stop before pi's run starts is sent again when the run starts", async () => {
    const controller = new AbortController();
    controller.abort();
    const fake = new FakePi([{ records: loadPiFixture("abort") }]);
    const events = await drain(engine(fake).runTurn(request({ signal: controller.signal })));
    expect(fake.runs[0]?.sent.filter((record) => record["type"] === "abort")).toHaveLength(2);
    expect(events.at(-1)).toEqual({ kind: "turn_failed", reason: "The turn was stopped." });
  });

  test("a stop on a pi that ignores the abort stops the process after a grace time", async () => {
    const deaf = deafPi();
    const controller = new AbortController();
    const turn = drain(
      engine(new FakePi([]), { start: deaf.start, stopGraceMs: 20 }).runTurn(request({ signal: controller.signal })),
    );
    await Bun.sleep(10);
    controller.abort();
    expect(await turn).toEqual([{ kind: "turn_failed", reason: "The turn was stopped." }]);
    expect(deaf.sent).toContainEqual({ type: "abort" });
    expect(deaf.closeTimeouts[0]).toBe(0);
  });

  test("a close that fails still ends the turn with one event", async () => {
    const deaf = deafPi();
    const failingClose: PiProcessStarter = (command, options) => {
      const pi = deaf.start(command, options);
      return {
        send: (record) => {
          pi.send(record);
        },
        records: pi.records,
        close: async (timeoutMs) => {
          await pi.close(timeoutMs);
          throw new Error("taskkill failed");
        },
        stderrTail: () => pi.stderrTail(),
      };
    };
    const controller = new AbortController();
    controller.abort();
    const events = await drain(
      engine(new FakePi([]), { start: failingClose, stopGraceMs: 20 }).runTurn(request({ signal: controller.signal })),
    );
    expect(events).toEqual([{ kind: "turn_failed", reason: "The turn was stopped." }]);
  });

  test("a caller that leaves the stream early still stops pi", async () => {
    const deaf = deafPi({ deltas: 20 });
    for await (const event of engine(new FakePi([]), { start: deaf.start }).runTurn(request())) {
      if (event.kind === "text_delta") break;
    }
    expect(deaf.closeTimeouts).toEqual([0]);
  });

  test("a stopped turn that pi ends in time leaves no stop timer behind", async () => {
    const controller = new AbortController();
    const fake = new FakePi([{ records: loadPiFixture("abort") }]);
    const closeTimeouts: number[] = [];
    const counted: PiProcessStarter = (command, options) => {
      const pi = fake.start(command, options);
      return {
        send: (record) => {
          pi.send(record);
        },
        records: pi.records,
        close: (timeoutMs) => {
          closeTimeouts.push(timeoutMs);
          return pi.close(timeoutMs);
        },
        stderrTail: () => pi.stderrTail(),
      };
    };
    for await (const _event of engine(fake, { start: counted, stopGraceMs: 20, closeTimeoutMs: 7 }).runTurn(
      request({ signal: controller.signal }),
    )) {
      controller.abort();
    }
    await Bun.sleep(60);
    expect(closeTimeouts).toEqual([7]);
  });

  test("a refused prompt, a dead process and a failed start each end the turn once", async () => {
    const refused = new FakePi([
      { records: [{ type: "response", command: "prompt", success: false, error: "Agent is already processing." }] },
    ]);
    expect(await drain(engine(refused).runTurn(request()))).toEqual([
      { kind: "turn_failed", reason: "Agent is already processing." },
    ]);
    const dead = new FakePi([{ records: [{ type: "agent_start" }], stderr: "No API key for provider openai\n" }]);
    expect(await drain(engine(dead).runTurn(request()))).toEqual([
      { kind: "turn_failed", reason: "pi stopped before the turn ended. No API key for provider openai" },
    ]);
    const missing = new PiEngine({
      command: ["pi"],
      workFolder: join(folder, "pi"),
      models: { opus: null, sonnet: null, haiku: null },
      start: () => {
        throw new Error("pi is not installed");
      },
    });
    expect(await drain(missing.runTurn(request()))).toEqual([
      { kind: "turn_failed", reason: "pi could not start: pi is not installed" },
    ]);
    const google = { command: "uvx", args: [], environment: { SECRET: "s" } };
    await drain(missing.runTurn(request({ mcpServers: { google } })));
    expect(readdirSync(join(folder, "pi", "mcp-servers"))).toEqual([]);
    // A specs file that cannot be written fails the turn once, like a pi that cannot start.
    rmSync(join(folder, "pi", "mcp-servers"), { recursive: true });
    writeFileSync(join(folder, "pi", "mcp-servers"), "not a folder");
    const blocked = await drain(engine(new FakePi([])).runTurn(request({ mcpServers: { google } })));
    expect(blocked).toHaveLength(1);
    expect(blocked[0]?.kind).toBe("turn_failed");
    expect(JSON.stringify(blocked[0])).toContain("Eva could not write the MCP server list");
  });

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

describe("the file wall of a pi Project chat (#711)", () => {
  /** The recorded approval, as if pi asked about this tool call instead. */
  function asking(toolName: string, input: Record<string, unknown>): PiRecord[] {
    return loadPiFixture("approval-allowed").map((record) =>
      record["type"] === "extension_ui_request"
        ? { ...record, message: JSON.stringify({ toolName, toolCallId: "call_wall", input }) }
        : record,
    );
  }

  async function answer(toolName: string, input: Record<string, unknown>, cwd: string, area: string): Promise<unknown> {
    const fake = new FakePi([{ records: asking(toolName, input) }]);
    await drain(
      engine(fake).runTurn(
        request({
          mode: "project",
          appendSystemPrompt: null,
          startFolder: cwd,
          fileWall: { area, closed: [folder], readable: [], socketFilter: true },
        }),
      ),
    );
    return (fake.runs[0]?.sent[1] as { confirmed?: boolean } | undefined)?.confirmed;
  }

  test("a file tool outside the chat's folder is refused, and one inside runs with no question", async () => {
    const area = join(folder, "Projects", "example-app", "repos", "clone-0");
    mkdirSync(area, { recursive: true });
    expect(await answer("read", { path: join(folder, "AGENTS.md") }, area, area)).toBe(false);
    expect(await answer("write", { path: "../../../../Notes/a.md" }, area, area)).toBe(false);
    expect(await answer("ls", { path: folder }, area, area)).toBe(false);
    expect(await answer("find", { pattern: "../**" }, area, area)).toBe(false);
    expect(await answer("grep", { pattern: "x", path: folder }, area, area)).toBe(false);
    expect(await answer("read", { path: "src/a.ts" }, area, area)).toBe(true);
    expect(await answer("edit", { path: join(area, "a.ts") }, area, area)).toBe(true);
    // A write to the folder's own pi settings could run code at the next turn. A read of them is fine.
    expect(await answer("write", { path: ".pi/extensions/x.ts" }, area, area)).toBe(false);
    expect(await answer("read", { path: ".pi/settings.json" }, area, area)).toBe(true);
    // pi has no shell wall: the status says so.
    expect(await answer("bash", { command: "cat ../../AGENTS.md" }, area, area)).toBe(true);
  });

  test("a chat in a clone reads its project's notes, writes none, and opens no other clone (#774)", async () => {
    const project = join(folder, "Projects", "example-app");
    const area = join(project, "repos", "clone-0");
    mkdirSync(area, { recursive: true });
    mkdirSync(join(project, "repos", "clone-1"), { recursive: true });
    const wall = {
      area,
      closed: [folder, join(project, "repos")],
      readable: [],
      readOnly: [project],
      socketFilter: true,
    };
    const answerIn = async (toolName: string, input: Record<string, unknown>): Promise<unknown> => {
      const fake = new FakePi([{ records: asking(toolName, input) }]);
      await drain(
        engine(fake).runTurn(request({ mode: "project", appendSystemPrompt: null, startFolder: area, fileWall: wall })),
      );
      return (fake.runs[0]?.sent[1] as { confirmed?: boolean } | undefined)?.confirmed;
    };
    expect(await answerIn("read", { path: "../../plan.md" })).toBe(true);
    expect(await answerIn("write", { path: "../../plan.md" })).toBe(false);
    expect(await answerIn("edit", { path: join(project, "plan.md") })).toBe(false);
    expect(await answerIn("read", { path: "../clone-1/a.ts" })).toBe(false);
    expect(await answerIn("write", { path: "a.ts" })).toBe(true);
    // A listing of the project folder reaches no clone. A search of it would, and so is refused.
    expect(await answerIn("ls", { path: "../.." })).toBe(true);
    expect(await answerIn("grep", { pattern: "x", path: "../.." })).toBe(false);
    // An extension's tool may write: only pi's own reads open the project folder.
    expect(await answerIn("custom_tool", { path: "../../plan.md" })).toBe(false);
  });

  test("the extension's refusal names no vault, and says that the path can be outside the chat's folder", () => {
    expect(approvalExtensionSource).toContain("outside this chat's folder");
    expect(approvalExtensionSource).not.toContain("vault");
    expect(approvalExtensionSource).toContain(approvalReasonTitle);
  });
});

describe("the question form of a pi Assistant chat (#813)", () => {
  const formQuestion = {
    question: "Which format?",
    header: "Format",
    options: [
      { label: "PDF", description: "A printable file" },
      { label: "Markdown", description: "A note" },
    ],
    multiSelect: false,
  };

  /** pi's records of one turn in which the model's AskUserQuestion tool opens Eva's dialog. */
  function formTurn(input: Record<string, unknown>): PiRecord[] {
    return loadPiFixture("approval-allowed").map((record) =>
      record["type"] === "extension_ui_request"
        ? { ...record, method: "editor", title: questionTitle, prefill: JSON.stringify(input) }
        : record,
    );
  }

  test("Eva loads the question tool in Assistant chats only", async () => {
    const assistant = new FakePi([{ records: loadPiFixture("plain") }]);
    await drain(engine(assistant).runTurn(request()));
    const tool = join(folder, "pi", "eva-question-extension.ts");
    expect(assistant.runs[0]?.command).toContain(tool);
    expect(readFileSync(tool, "utf8")).toBe(questionExtensionSource);

    const project = new FakePi([{ records: loadPiFixture("plain") }]);
    await drain(engine(project).runTurn(request({ mode: "project", appendSystemPrompt: null, pluginFolders: [] })));
    expect(project.runs[0]?.command).not.toContain(tool);
  });

  test("the form reaches the person, and the answers go back by question text", async () => {
    const shown: unknown[] = [];
    const fake = new FakePi([{ records: formTurn({ questions: [formQuestion] }) }]);
    await drain(
      engine(fake).runTurn(
        request({
          askQuestions: (toolName, questions) => {
            shown.push({ toolName, questions });
            return Promise.resolve([{ selected: [1] }]);
          },
        }),
      ),
    );
    expect(shown).toEqual([{ toolName: "AskUserQuestion", questions: [formQuestion] }]);
    const answer = fake.runs[0]?.sent.find((record) => record["type"] === "extension_ui_response");
    expect(JSON.parse(String(answer?.["value"]))).toEqual({ answers: { "Which format?": "Markdown" } });
  });

  test("a declined form tells the model so", async () => {
    const fake = new FakePi([{ records: formTurn({ questions: [formQuestion] }) }]);
    await drain(engine(fake).runTurn(request({ askQuestions: () => Promise.resolve("declined") })));
    const answer = fake.runs[0]?.sent.find((record) => record["type"] === "extension_ui_response");
    expect(JSON.parse(String(answer?.["value"]))).toEqual({
      refused: "The person chose not to answer these questions.",
    });
  });

  test("a form that Eva cannot read asks the model to ask in plain text, with no question to the person", async () => {
    let asked = false;
    const fake = new FakePi([{ records: formTurn({ questions: [] }) }]);
    await drain(
      engine(fake).runTurn(
        request({
          askQuestions: () => {
            asked = true;
            return Promise.resolve("declined");
          },
        }),
      ),
    );
    expect(asked).toBe(false);
    const answer = fake.runs[0]?.sent.find((record) => record["type"] === "extension_ui_response");
    expect(JSON.parse(String(answer?.["value"]))).toEqual({ refused: askInTextMessage });
  });
});

describe("the question form when it cannot be answered (#813)", () => {
  const formQuestion = { question: "Which format?", options: [{ label: "PDF" }] };

  function formTurn(prefill: string): PiRecord[] {
    return loadPiFixture("approval-allowed").map((record) =>
      record["type"] === "extension_ui_request"
        ? { ...record, method: "editor", title: questionTitle, prefill }
        : record,
    );
  }

  async function reply(prefill: string, overrides: Partial<TurnRequest>): Promise<unknown> {
    const fake = new FakePi([{ records: formTurn(prefill) }]);
    await drain(engine(fake).runTurn(request(overrides)));
    const answer = fake.runs[0]?.sent.find((record) => record["type"] === "extension_ui_response");
    return JSON.parse(String(answer?.["value"]));
  }

  test("an expired form, a core that fails, or a broken input still answers pi", async () => {
    const prefill = JSON.stringify({ questions: [formQuestion] });
    expect(await reply(prefill, { askQuestions: () => Promise.resolve("expired") })).toEqual({
      refused: askInTextMessage,
    });
    expect(await reply(prefill, { askQuestions: () => Promise.reject(new Error("broken")) })).toEqual({
      refused: askInTextMessage,
    });
    expect(await reply("not JSON", {})).toEqual({ refused: askInTextMessage });
  });

  test("a form with Claude Code's optional fields left out still reaches the person", async () => {
    const shown: unknown[] = [];
    const answer = await reply(JSON.stringify({ questions: [formQuestion] }), {
      askQuestions: (_tool, questions) => {
        shown.push(...questions);
        return Promise.resolve([{ selected: [0] }]);
      },
    });
    expect(shown).toEqual([
      { question: "Which format?", header: "", options: [{ label: "PDF", description: "" }], multiSelect: false },
    ]);
    expect(answer).toEqual({ answers: { "Which format?": "PDF" } });
  });
});

describe("the question tool inside pi (#813)", () => {
  type Tool = Parameters<QuestionPi["registerTool"]>[0];

  function registered(): Tool {
    const tools: Tool[] = [];
    evaQuestions({
      registerTool: (definition) => {
        tools.push(definition);
      },
    });
    const [tool] = tools;
    if (tool === undefined) throw new Error("No tool registered.");
    return tool;
  }

  function context(reply: string | undefined): QuestionContext & { titles: string[]; prefills: string[] } {
    const titles: string[] = [];
    const prefills: string[] = [];
    return {
      titles,
      prefills,
      hasUI: true,
      ui: {
        editor: (title, prefill) => {
          titles.push(title);
          prefills.push(prefill ?? "");
          return Promise.resolve(reply);
        },
      },
    };
  }

  test("Eva's copy of the title matches the tool", () => {
    expect(questionToolTitle).toBe(questionTitle);
    expect(noAnswer).toBe(askInTextMessage);
    expect(questionExtensionSource).toContain(`"${questionTitle}"`);
    expect(registered().name).toBe("AskUserQuestion");
  });

  test("the answers become the tool result", async () => {
    const tool = registered();
    const ui = context(JSON.stringify({ answers: { "Which format?": "Markdown" } }));
    const result = await tool.execute(
      "call-1",
      { questions: [{ question: "Which format?" }] },
      undefined,
      undefined,
      ui,
    );
    expect(ui.titles).toEqual([questionTitle]);
    expect(JSON.parse(ui.prefills[0] ?? "")).toEqual({ questions: [{ question: "Which format?" }] });
    expect(result.content).toEqual([
      {
        type: "text",
        text: 'The person answered your questions, as JSON by question: {"Which format?":"Markdown"}. Go on with these answers.',
      },
    ]);
  });

  test("a refusal or a cancel fails the call with the reason", async () => {
    const tool = registered();
    const failure = async (reply: string | undefined): Promise<string> => {
      const error = await tool
        .execute("call-1", {}, undefined, undefined, context(reply))
        .catch((thrown: unknown) => thrown);
      return error instanceof Error ? error.message : "no failure";
    };
    expect(await failure(JSON.stringify({ refused: "No." }))).toBe("No.");
    expect(await failure(undefined)).toBe(askInTextMessage);
    expect(await failure("not JSON")).toBe(askInTextMessage);
  });
});

describe("the subagents of a pi Assistant chat (#824)", () => {
  /** pi's records of one turn in which the model's Task tool opens Eva's subagent dialog. */
  function taskTurn(description: string): PiRecord[] {
    return loadPiFixture("approval-allowed").map((record) =>
      record["type"] === "extension_ui_request"
        ? {
            ...record,
            method: "editor",
            title: subagentTitle,
            prefill: JSON.stringify({ toolCallId: "call-7", input: { description, prompt: "Find the notes." } }),
          }
        : record,
    );
  }

  function reply(fake: FakePi): unknown {
    const answer = fake.runs[0]?.sent.find((record) => record["type"] === "extension_ui_response");
    return JSON.parse(String(answer?.["value"]));
  }

  test("Eva loads the subagent tool in Assistant chats only, and never in a subagent", async () => {
    const fake = new FakePi([{ records: taskTurn("Find notes") }, { records: loadPiFixture("plain") }]);
    await drain(engine(fake).runTurn(request()));
    const tool = join(folder, "pi", "eva-subagent-extension.ts");
    expect(fake.runs[0]?.command).toContain(tool);
    expect(readFileSync(tool, "utf8")).toBe(subagentExtensionSource);
    // The subagent is a fresh turn with Eva's own approvals, but no subagents and no question form.
    expect(fake.runs[1]?.command).toContain(join(folder, "pi", "eva-approval-extension.ts"));
    expect(fake.runs[1]?.command).not.toContain(tool);
    // Nobody continues a subagent, so its text stays off the disk.
    expect(fake.runs[1]?.command).toContain("--no-session");
    expect(fake.runs[1]?.command).not.toContain("--session");
    expect(fake.runs[1]?.command).not.toContain(join(folder, "pi", "eva-question-extension.ts"));

    const project = new FakePi([{ records: loadPiFixture("plain") }]);
    await drain(engine(project).runTurn(request({ mode: "project", appendSystemPrompt: null, pluginFolders: [] })));
    expect(project.runs[0]?.command).not.toContain(tool);
  });

  test("a subagent shows as a task, gets the prompt, and gives its last answer back", async () => {
    const fake = new FakePi([{ records: taskTurn("Find notes") }, { records: loadPiFixture("plain") }]);
    const events = await drain(engine(fake).runTurn(request()));
    expect(events.filter((event) => event.kind === "task_changed")).toEqual([
      { kind: "task_changed", taskId: "call-7", description: "Find notes", state: "running" },
      { kind: "task_changed", taskId: "call-7", description: "Find notes", state: "done" },
    ]);
    expect(reply(fake)).toEqual({ result: "Hello from the fake model. You said: plain hello" });
    const prompt = String(fake.runs[1]?.sent[0]?.["message"]);
    expect(prompt).toStartWith(subagentPreamble);
    expect(prompt).toEndWith("Find the notes.");
    // The subagent's own text stays out of the chat: only the task shows.
    expect(events.filter((event) => event.kind === "text").map((event) => event.text)).not.toContain(
      "Hello from the fake model. You said: plain hello",
    );
    // The subagent's tokens count in the turn's totals.
    const finished = events.at(-1);
    expect(finished).toMatchObject({ kind: "turn_finished" });
    if (finished?.kind !== "turn_finished") throw new Error("The turn did not finish.");
    expect(finished.usage.inputTokens).toBeGreaterThan(1000);
  });

  test("a subagent's action on Allow runs with no request to the person (#914)", async () => {
    const asked: ApprovalRequest[] = [];
    const ask = (approval: ApprovalRequest): Promise<ApprovalAnswer> => {
      asked.push(approval);
      return Promise.resolve("deny");
    };
    const levels = { ...defaultOutwardActionLevels, pushCode: "allow" } as const;
    const push = withCommand(loadPiFixture("approval-denied"), "rm -rf ./scratch-dir", "git push origin main");
    const fake = new FakePi([{ records: taskTurn("Push it") }, { records: push }]);
    await drain(engine(fake).runTurn(request({ requestApproval: ask, outwardActionLevels: () => levels })));
    expect(asked).toEqual([]);
    expect(fake.runs[1]?.sent[1]).toMatchObject({ type: "extension_ui_response", confirmed: true });
  });

  test("a change to the config.json of the instance asks, even when every level is Allow (#1144)", async () => {
    const asked: ApprovalRequest[] = [];
    const ask = (approval: ApprovalRequest): Promise<ApprovalAnswer> => {
      asked.push(approval);
      return Promise.resolve("deny");
    };
    const levels = Object.fromEntries(
      outwardActionCategories.map((category) => [category, "allow"]),
    ) as OutwardActionLevels;
    const write = withCommand(
      loadPiFixture("approval-denied"),
      "rm -rf ./scratch-dir",
      "echo {} > $EVA_HOME/config.json",
    );
    const fake = new FakePi([{ records: write }]);
    const home = { PATH: "/bin", EVA_HOME: "/srv/eva-homes/eva-demo" };
    await drain(
      engine(fake).runTurn(request({ requestApproval: ask, outwardActionLevels: () => levels, environment: home })),
    );
    expect(asked).toHaveLength(1);
  });

  test("a failed subagent tells the model why, and its task shows as failed", async () => {
    const ready = { records: [{ status: "ready", provider: "fake", authType: "api_key" }], oneShot: true };
    const fake = new FakePi([{ records: taskTurn("Broken") }, { records: loadPiFixture("error-401") }, ready]);
    const events = await drain(engine(fake).runTurn(request()));
    expect(events.filter((event) => event.kind === "task_changed").at(-1)).toMatchObject({ state: "failed" });
    expect(String((reply(fake) as { failed?: unknown }).failed)).toContain("401");
  });

  test("a subagent dialog outside an Assistant chat runs nothing", async () => {
    const fake = new FakePi([{ records: taskTurn("Find notes") }]);
    await drain(engine(fake).runTurn(request({ mode: "project", appendSystemPrompt: null, pluginFolders: [] })));
    expect(fake.runs).toHaveLength(1);
    expect(reply(fake)).toEqual({ failed: "This chat cannot run subagents." });
  });
});

describe("the subagent tool inside pi (#824)", () => {
  type Tool = Parameters<SubagentPi["registerTool"]>[0];

  function registered(): Tool {
    const tools: Tool[] = [];
    evaSubagents({
      registerTool: (definition) => {
        tools.push(definition);
      },
    });
    const [tool] = tools;
    if (tool === undefined) throw new Error("No tool registered.");
    return tool;
  }

  function context(reply: string | undefined, prefills: string[] = []): SubagentContext {
    return {
      hasUI: true,
      ui: {
        editor: (title, prefill) => {
          expect(title).toBe(subagentTitle);
          prefills.push(prefill ?? "");
          return Promise.resolve(reply);
        },
      },
    };
  }

  test("Eva's copy of the title matches the tool, and the tool has Claude Code's name", () => {
    expect(subagentToolTitle).toBe(subagentTitle);
    expect(subagentExtensionSource).toContain(`"${subagentTitle}"`);
    expect(registered().name).toBe("Task");
  });

  test("the result becomes the tool result, and a failure fails the call", async () => {
    const tool = registered();
    const prefills: string[] = [];
    const input = { description: "Find notes", prompt: "Find them." };
    const result = await tool.execute(
      "call-1",
      input,
      undefined,
      undefined,
      context('{"result":"Found 3."}', prefills),
    );
    expect(result.content).toEqual([{ type: "text", text: "Found 3." }]);
    expect(JSON.parse(prefills[0] ?? "")).toEqual({ toolCallId: "call-1", input });
    const failure = async (reply: string | undefined): Promise<string> => {
      const error = await tool
        .execute("c", input, undefined, undefined, context(reply))
        .catch((thrown: unknown) => thrown);
      return error instanceof Error ? error.message : "no failure";
    };
    expect(await failure('{"failed":"The turn was stopped."}')).toBe("The turn was stopped.");
    expect(await failure(undefined)).toBe("The subagent stopped with no answer.");
  });
});

describe("the bound on subagents that run at once (#824)", () => {
  test("work past the bound waits, in order, and a failure frees its place", async () => {
    const slots = new Slots(2);
    let running = 0;
    let most = 0;
    const order: number[] = [];
    const work =
      (index: number, fails = false) =>
      async (): Promise<number> => {
        running += 1;
        most = Math.max(most, running);
        await Bun.sleep(5);
        running -= 1;
        order.push(index);
        if (fails) throw new Error("failed");
        return index;
      };
    const results = await Promise.allSettled([
      slots.run(work(1)),
      slots.run(work(2, true)),
      slots.run(work(3)),
      slots.run(work(4)),
    ]);
    expect(most).toBe(2);
    expect(order).toEqual([1, 2, 3, 4]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected", "fulfilled", "fulfilled"]);
  });
});

describe("a stop while a subagent works (#824)", () => {
  test("ends the subagent and the turn, once", async () => {
    const outer = new FakePi([
      {
        records: loadPiFixture("approval-allowed").map((record) =>
          record["type"] === "extension_ui_request"
            ? {
                ...record,
                method: "editor",
                title: subagentTitle,
                prefill: JSON.stringify({ toolCallId: "call-9", input: { description: "Slow", prompt: "Wait." } }),
              }
            : record,
        ),
      },
    ]);
    const stuck = deafPi();
    let runs = 0;
    const start: PiProcessStarter = (command, options) => {
      runs += 1;
      if (runs === 1) return outer.start(command, options);
      // The stop comes once the subagent's own pi runs.
      setTimeout(() => {
        controller.abort();
      }, 5);
      return stuck.start(command, options);
    };
    const controller = new AbortController();
    const events: EngineEventPayload[] = [];
    for await (const event of engine(outer, { start, stopGraceMs: 10 }).runTurn(
      request({ signal: controller.signal }),
    )) {
      events.push(event);
    }
    expect(stuck.closeTimeouts.length).toBeGreaterThan(0);
    expect(events.filter((event) => event.kind === "turn_finished" || event.kind === "turn_failed")).toHaveLength(1);
  });
});

describe("background subagents of a pi Assistant chat (#843)", () => {
  /** A pi that answers each command with the records that `reply` gives, as a real pi does over RPC. */
  function scriptedPi(reply: (record: PiRecord, push: (record: PiRecord) => void) => void): {
    readonly process: PiProcess;
    readonly sent: PiRecord[];
  } {
    const sent: PiRecord[] = [];
    const outbox: PiRecord[] = [];
    let wake: (() => void) | null = null;
    let closed = false;
    const push = (record: PiRecord): void => {
      outbox.push(record);
      wake?.();
    };
    async function* records(): AsyncIterable<PiRecord> {
      for (;;) {
        const next = outbox.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        if (closed) return;
        await new Promise<void>((resolve) => (wake = resolve));
        wake = null;
      }
    }
    return {
      process: {
        send: (record) => {
          sent.push(record);
          reply(record, push);
        },
        records: records(),
        close: () => {
          closed = true;
          wake?.();
          return Promise.resolve();
        },
        stderrTail: () => "",
      },
      sent,
    };
  }

  /** The rest of one answer of the model, after its tool calls. */
  function answerEnd(text: string, push: (record: PiRecord) => void): void {
    push({ type: "message_start", message: { role: "assistant" } });
    push({
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" },
    });
    push({ type: "agent_end", messages: [{ role: "assistant", stopReason: "stop" }] });
  }

  /** The model starts one background subagent, ends its answer, and answers again with the result. */
  function chatPi(refusals = 0): ReturnType<typeof scriptedPi> {
    let refused = 0;
    return scriptedPi((record, push) => {
      if (record["type"] === "get_state") push({ type: "response", id: record["id"], success: true, data: {} });
      else if (record["type"] === "extension_ui_response") answerEnd("I started it.", push);
      else if (record["type"] === "prompt" && record["message"] === "Hello") {
        push({ type: "agent_start" });
        push({
          type: "extension_ui_request",
          id: "dialog-1",
          method: "editor",
          title: subagentTitle,
          prefill: JSON.stringify({
            toolCallId: "call-bg",
            input: { description: "Read notes", prompt: "Read them.", run_in_background: true },
          }),
        });
      } else if (record["type"] === "prompt" && refused < refusals) {
        // pi is still busy, such as with a compaction, and refuses the new round.
        refused += 1;
        push({ type: "response", id: record["id"], success: false, error: "Agent is already processing." });
      } else if (record["type"] === "prompt") {
        push({ type: "agent_start" });
        answerEnd(`Got it: ${String(record["message"]).includes("plain hello") ? "yes" : "no"}`, push);
      }
    });
  }

  async function run(
    chat: ReturnType<typeof scriptedPi>,
    subagent: PiProcessStarter,
    signal?: AbortSignal,
    options: Partial<ConstructorParameters<typeof PiEngine>[0]> = {},
  ): Promise<EngineEventPayload[]> {
    let runs = 0;
    const start: PiProcessStarter = (command, options) => {
      runs += 1;
      return runs === 1 ? chat.process : subagent(command, options);
    };
    return drain(
      engine(new FakePi([]), { start, ...options }).runTurn(request(signal === undefined ? {} : { signal })),
    );
  }

  test("the model goes on, and gets the result in a new round of the same turn", async () => {
    const chat = chatPi();
    const events = await run(chat, new FakePi([{ records: loadPiFixture("plain") }]).start);
    const reply = chat.sent.find((record) => record["type"] === "extension_ui_response");
    expect(JSON.parse(String(reply?.["value"]))).toEqual({ result: backgroundStartedNote });
    const followUp = chat.sent.filter((record) => record["type"] === "prompt").at(1);
    expect(String(followUp?.["message"])).toStartWith(backgroundResultsPreamble);
    expect(String(followUp?.["message"])).toContain('"Read notes" (done)');
    expect(events.filter((event) => event.kind === "task_changed").map((event) => event.state)).toEqual([
      "running",
      "done",
    ]);
    const texts = events.filter((event) => event.kind === "text").map((event) => event.text);
    expect(texts).toEqual(["I started it.", "Got it: yes"]);
    expect(events.at(-1)).toMatchObject({ kind: "turn_finished" });
    expect(events.filter((event) => event.kind === "turn_finished" || event.kind === "turn_failed")).toHaveLength(1);
  });

  test("a round that pi refuses goes again, and too many refusals fail the turn", async () => {
    const twice = chatPi(2);
    const events = await run(twice, new FakePi([{ records: loadPiFixture("plain") }]).start, undefined, {
      backgroundRetryMs: 1,
    });
    expect(events.filter((event) => event.kind === "text").map((event) => event.text)).toContain("Got it: yes");
    expect(events.at(-1)).toMatchObject({ kind: "turn_finished" });

    const always = chatPi(10);
    const failed = await run(always, new FakePi([{ records: loadPiFixture("plain") }]).start, undefined, {
      backgroundRetryMs: 1,
    });
    expect(failed.at(-1)).toEqual({ kind: "turn_failed", reason: "Agent is already processing." });
    // The first try and 3 more.
    expect(always.sent.filter((record) => record["id"] === "eva-background")).toHaveLength(4);
  });

  test("a stop while pi waits for a background subagent ends the turn once", async () => {
    const chat = chatPi();
    // The subagent's pi ends at an abort, as a real pi does. The chat's idle pi ignores it.
    const sub = scriptedPi((record) => {
      if (record["type"] === "abort") void sub.process.close(0);
    });
    const controller = new AbortController();
    const subagent: PiProcessStarter = () => {
      setTimeout(() => {
        controller.abort();
      }, 5);
      return sub.process;
    };
    const started = Date.now();
    const events = await run(chat, subagent, controller.signal);
    // At once, not after the hard stop of 15 s.
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(events.at(-1)).toEqual({ kind: "turn_failed", reason: "The turn was stopped." });
    expect(events.filter((event) => event.kind === "turn_finished" || event.kind === "turn_failed")).toHaveLength(1);
    // No new round starts after the stop.
    expect(chat.sent.filter((record) => record["type"] === "prompt")).toHaveLength(1);
  });
});
