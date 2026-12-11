import { defaultOutwardActionLevels } from "../../../../src/shared/outward-actions.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";
import { buildQueryOptions } from "../../../../src/engines/claude-code/claude-code-adapter.ts";
import {
  chatDataFolders,
  claudeShellFolders,
  fileWallSandbox,
  outsideMessage,
  searchMessage,
} from "../../../../src/engines/claude-code/claude-code-file-wall.ts";
import type { ApprovalAnswer, QuestionsOutcome, TurnRequest } from "../../../../src/shared/engine-port.ts";
import { chatTemporaryFolder } from "../../../../src/shared/shell-wall-settings.ts";

let vault: string;
let clone: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-wall-"));
  clone = join(vault, "Projects", "2025-03-02-1015-example-app", "repos", "clone-0");
  mkdirSync(join(clone, "src"), { recursive: true });
  writeFileSync(join(vault, "AGENTS.md"), "# Map\n");
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function projectRequest(overrides: Partial<TurnRequest> = {}): TurnRequest {
  return {
    mode: "project",
    history: { kind: "new", engineSessionId: "session-1" },
    startFolder: clone,
    projectFolder: join(vault, "Projects", "2025-03-02-1015-example-app"),
    prompt: "Hello",
    model: "opus",
    effort: null,
    appendSystemPrompt: null,
    pluginFolders: [],
    mcpServers: {},
    trusted: true,
    harnessMemory: true,
    folderHooks: true,
    fileWall: { area: clone, closed: [vault, "/srv/projects"], readable: [join(vault, "gh")], socketFilter: true },
    environment: { PATH: "/bin" },
    requestApproval: () => Promise.resolve<ApprovalAnswer>("allow"),
    outwardActionLevels: () => defaultOutwardActionLevels,
    askQuestions: () => Promise.resolve<QuestionsOutcome>("declined"),
    signal: new AbortController().signal,
    ...overrides,
  };
}

/** The one PreToolUse callback that Eva adds for the wall. */
function wallHook(options: Options): HookCallback {
  const hook = options.hooks?.PreToolUse?.[0]?.hooks[0];
  if (hook === undefined) throw new Error("No PreToolUse hook.");
  return hook;
}

async function decide(options: Options, tool: string, input: Record<string, unknown>): Promise<unknown> {
  const answer = await wallHook(options)(
    {
      hook_event_name: "PreToolUse",
      tool_name: tool,
      tool_input: input,
      tool_use_id: "t1",
    } as Parameters<HookCallback>[0],
    "t1",
    { signal: new AbortController().signal },
  );
  return (answer as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision;
}

describe("the file wall of a Claude Code Project chat (#711)", () => {
  test("the shell runs in the sandbox: the vault and each root closed for reads, the chat's folder open", () => {
    const options = buildQueryOptions(projectRequest(), "/bin/claude", "auto");
    expect(options.settings).toMatchObject({
      sandbox: {
        enabled: true,
        // A machine with no sandbox runs the turn on, and Eva's status says so.
        failIfUnavailable: false,
        allowUnsandboxedCommands: false,
        // A Bash call still asks the person, as before the wall.
        autoAllowBashIfSandboxed: false,
        filesystem: {
          denyRead: [vault, "/srv/projects"],
          // The git login that a push needs stays readable, though the instance folder is closed.
          allowRead: [clone, join(vault, "gh")],
        },
      },
    });
    const writes = (options.settings as { sandbox: { filesystem: { allowWrite: string[] } } }).sandbox.filesystem
      .allowWrite;
    expect(writes).toContain(clone);
    expect(writes).toContain(tmpdir());
    // A process outside the sandbox reuses a home cache with no real check, so the shell writes none (#1149).
    expect(writes).toEqual([clone, tmpdir()]);
    expect(options.env?.["UV_CACHE_DIR"]).toBeUndefined();
    expect(options.settings).toMatchObject({ sandbox: { network: { allowLocalBinding: true } } });
    // In auto mode, a host that no rule names goes to Claude Code's classifier: the common ones are named.
    const hosts = (options.settings as { sandbox: { network: { allowedDomains: string[] } } }).sandbox.network
      .allowedDomains;
    expect(hosts).toContain("github.com");
    expect(hosts).toContain("registry.npmjs.org");
    expect(hosts).toContain("pypi.org");
    // Eva's own API listens on this computer and on the tailnet.
    const denied = (options.settings as { sandbox: { network: { deniedDomains: string[] } } }).sandbox.network
      .deniedDomains;
    for (const host of ["localhost", "127.0.0.1", "*.ts.net"]) expect(denied).toContain(host);
    // The sandbox refuses its whole config for one bad host. An IPv6 address needs brackets, such as `[::1]`.
    for (const host of [...hosts, ...denied])
      expect(host).toMatch(/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$|^\[[0-9a-f:]+\]$/);
  });

  test("a file tool outside the chat's folder is refused in every mode, and one inside keeps its mode's path", async () => {
    for (const mode of ["bypassPermissions", "auto"] as const) {
      const options = buildQueryOptions(projectRequest(), "/bin/claude", mode);
      expect(await decide(options, "Read", { file_path: join(vault, "AGENTS.md") })).toBe("deny");
      expect(await decide(options, "Read", { file_path: "../../../../AGENTS.md" })).toBe("deny");
      expect(await decide(options, "Write", { file_path: join(clone, "src", "new.ts") })).toBeUndefined();
      expect(await decide(options, "Edit", { file_path: "src/a.ts" })).toBeUndefined();
      expect(await decide(options, "NotebookEdit", { notebook_path: join(vault, "n.ipynb") })).toBe("deny");
      expect(await decide(options, "Glob", { pattern: "**/*.md", path: vault })).toBe("deny");
      expect(await decide(options, "Glob", { pattern: join(vault, "*.md") })).toBe("deny");
      expect(await decide(options, "Glob", { pattern: "src/**/*.ts" })).toBeUndefined();
      expect(await decide(options, "Grep", { pattern: "x", path: vault })).toBe("deny");
      expect(await decide(options, "Grep", { pattern: "x", file_path: join(vault, "AGENTS.md") })).toBe("deny");
      expect(await decide(options, "Grep", { pattern: "x", glob: "../**" })).toBe("deny");
      expect(await decide(options, "Grep", { pattern: "x" })).toBeUndefined();
      // A shell command is the sandbox's, and any other tool keeps its path.
      expect(await decide(options, "Bash", { command: "cat ../../../../AGENTS.md" })).toBeUndefined();
    }
  });

  test.skipIf(process.platform === "win32")(
    "the file tools open no temporary folder that Eva refused, such as a link into the vault (#1156)",
    async () => {
      const secret = join(vault, "secret");
      const temporaryRoot = join(vault, "eva-temporary");
      const fileWall = { area: clone, closed: [vault], readable: [], socketFilter: true, temporaryRoot };
      mkdirSync(join(secret, basename(chatTemporaryFolder(fileWall) ?? "")), { recursive: true });
      symlinkSync(secret, temporaryRoot);
      const options = buildQueryOptions(projectRequest({ fileWall }), "/bin/claude", "auto");
      const own = chatTemporaryFolder(fileWall) ?? "";
      expect(await decide(options, "Read", { file_path: join(own, "note.md") })).toBe("deny");
      expect(options.env?.["CLAUDE_CODE_TMPDIR"]).toBeUndefined();
    },
  );

  test.skipIf(process.platform === "win32")(
    "the file tools open the chat's own temporary folder, where Claude Code saves a long output, but no other chat's (#1156)",
    async () => {
      const temporaryRoot = join(vault, "eva-temporary");
      const fileWall = { area: clone, closed: [vault], readable: [], socketFilter: true, temporaryRoot };
      const own = chatTemporaryFolder(fileWall) ?? "";
      const other = chatTemporaryFolder({ ...fileWall, area: join(clone, "..", "clone-1") }) ?? "";
      const options = buildQueryOptions(projectRequest({ fileWall }), "/bin/claude", "auto");
      expect(
        await decide(options, "Read", { file_path: join(own, "claude-1000", "tasks", "a.output") }),
      ).toBeUndefined();
      expect(await decide(options, "Read", { file_path: join(other, "claude-1000", "tasks", "a.output") })).toBe(
        "deny",
      );
    },
  );

  test.skipIf(process.platform === "win32")(
    "a root that another user aimed at a system folder closes nothing: the chat's commands still run (#1156)",
    async () => {
      const system = mkdtempSync(join(tmpdir(), "eva-system-"));
      const temporaryRoot = join(vault, "..", `${basename(vault)}-root`);
      try {
        symlinkSync(system, temporaryRoot);
        const fileWall = {
          area: clone,
          closed: [vault, temporaryRoot],
          readable: [],
          socketFilter: true,
          temporaryRoot,
        };
        const options = buildQueryOptions(projectRequest({ fileWall }), "/bin/claude", "auto");
        expect(await decide(options, "Read", { file_path: join(system, "bash") })).toBeUndefined();
        const sandbox = (options.settings as { sandbox: { filesystem: { denyRead: string[] } } }).sandbox;
        expect(sandbox.filesystem.denyRead).not.toContain(temporaryRoot);
      } finally {
        rmSync(temporaryRoot, { force: true });
        rmSync(system, { recursive: true, force: true });
      }
    },
  );

  test("a cache folder that Eva cannot make costs the caches, not the turn or the wall (#1149)", () => {
    // A file where the cache root must go: no folder can be made inside it.
    writeFileSync(join(vault, "tool-caches"), "");
    const fileWall = {
      area: clone,
      closed: [vault],
      readable: [],
      socketFilter: true,
      cacheRoot: join(vault, "tool-caches"),
    };
    const options = buildQueryOptions(projectRequest({ fileWall }), "/bin/claude", "auto");
    expect(options.env?.["CLAUDE_ENV_FILE"]).toBeUndefined();
    expect(options.settings).toMatchObject({ sandbox: { enabled: true, filesystem: { denyRead: [vault] } } });
  });

  test("a specialist chat, which turns off the hooks of its settings, keeps Eva's own wall", () => {
    const folder = join(vault, "Projects", "2025-03-02-1015-coach");
    const options = buildQueryOptions(
      projectRequest({
        startFolder: folder,
        projectFolder: folder,
        folderHooks: false,
        fileWall: { area: folder, closed: [vault], readable: [], socketFilter: true },
      }),
      "/bin/claude",
      "auto",
    );
    expect(options.settings).toMatchObject({ disableAllHooks: true, sandbox: { enabled: true } });
    expect(options.hooks?.PreToolUse).toHaveLength(1);
  });

  test("an untrusted clone keeps the wall too", () => {
    const options = buildQueryOptions(projectRequest({ trusted: false }), "/bin/claude", "auto");
    expect(options.settings).toMatchObject({ sandbox: { enabled: true } });
    expect(options.hooks?.PreToolUse).toHaveLength(1);
  });

  test("an Assistant chat has no wall", () => {
    const options = buildQueryOptions(
      projectRequest({ mode: "assistant", projectFolder: null, fileWall: null, appendSystemPrompt: "Eva." }),
      "/bin/claude",
      "auto",
    );
    expect(options.hooks).toBeUndefined();
    expect((options.settings as { sandbox?: unknown }).sandbox).toBeUndefined();
  });
});

describe("the file wall, after the review of #711", () => {
  test("a file write that could run code at the next turn is refused, and a read of the same file is not", async () => {
    const options = buildQueryOptions(projectRequest(), "/bin/claude", "bypassPermissions");
    expect(await decide(options, "Write", { file_path: ".claude/settings.local.json" })).toBe("deny");
    expect(await decide(options, "Edit", { file_path: join(clone, ".mcp.json") })).toBe("deny");
    expect(await decide(options, "Write", { file_path: "example-app/.git/hooks/pre-commit" })).toBe("deny");
    expect(await decide(options, "Read", { file_path: ".claude/settings.local.json" })).toBeUndefined();
  });

  test("any tool with a path field is walled, and a relative path starts at the tool's own folder", async () => {
    const options = buildQueryOptions(projectRequest(), "/bin/claude", "auto");
    expect(await decide(options, "mcp__files__read", { path: join(vault, "AGENTS.md") })).toBe("deny");
    expect(await decide(options, "mcp__files__read", { paths: ["src", join(vault, "AGENTS.md")] })).toBe("deny");
    expect(await decide(options, "Read", { file_path: "~other/notes.md" })).toBe("deny");
    const answer = await wallHook(options)(
      {
        hook_event_name: "PreToolUse",
        tool_name: "Read",
        tool_input: { file_path: "AGENTS.md" },
        tool_use_id: "t1",
        cwd: vault,
      } as Parameters<HookCallback>[0],
      "t1",
      { signal: new AbortController().signal },
    );
    expect(answer).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  });

  test("the other files of the machine stay open to the file tools", async () => {
    const other = mkdtempSync(join(tmpdir(), "eva-elsewhere-"));
    try {
      const options = buildQueryOptions(projectRequest(), "/bin/claude", "auto");
      expect(await decide(options, "Read", { file_path: join(other, "x.log") })).toBeUndefined();
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });
});

describe("Claude Code's own folder for the chat (review of #711)", () => {
  test("the file tools read back the chat's large outputs and memory, and no other chat's history", async () => {
    const config = join(vault, "engines", "claude");
    const own = join(config, "projects", clone.replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(join(own, "memory"), { recursive: true });
    mkdirSync(join(config, "projects", "-assistant"), { recursive: true });
    const options = buildQueryOptions(
      projectRequest({ environment: { PATH: "/bin", CLAUDE_CONFIG_DIR: config } }),
      "/bin/claude",
      "auto",
    );
    expect(await decide(options, "Read", { file_path: join(own, "s1", "tool-results", "out.txt") })).toBeUndefined();
    expect(await decide(options, "Write", { file_path: join(own, "memory", "MEMORY.md") })).toBeUndefined();
    expect(await decide(options, "Read", { file_path: join(config, "projects", "-assistant", "s.jsonl") })).toBe(
      "deny",
    );
    expect(await decide(options, "Read", { file_path: join(config, ".credentials.json") })).toBe("deny");
  });

  test("a long start folder matches Claude Code's shortened name, which ends with a hash", () => {
    const config = join(vault, "engines", "claude");
    const start = join(vault, "x".repeat(250));
    const name = start.replace(/[^a-zA-Z0-9]/g, "-");
    const shortened = join(config, "projects", `${name.slice(0, 200)}-abc123`);
    mkdirSync(shortened, { recursive: true });
    expect(chatDataFolders(config, start)).toEqual([shortened]);
    expect(chatDataFolders(join(vault, "none"), start)).toEqual([]);
    expect(chatDataFolders(null, clone)).toEqual([]);
  });

  test("the shell reads Claude Code's shell setup, skills and plugins, but not its login or its history (#759)", () => {
    const config = join(vault, "engines", "claude");
    const request = projectRequest({ environment: { PATH: "/bin", CLAUDE_CONFIG_DIR: config } });
    const readable = (
      buildQueryOptions(request, "/bin/claude", "auto").settings as { sandbox: { filesystem: { allowRead: string[] } } }
    ).sandbox.filesystem.allowRead;
    for (const name of ["shell-snapshots", "session-env", "skills", "plugins"])
      expect(readable).toContain(join(config, name));
    expect(readable.some((folder) => folder.startsWith(join(config, "projects")))).toBe(false);
    expect(readable.some((folder) => join(config, ".credentials.json").startsWith(folder))).toBe(false);
    expect(claudeShellFolders(null)).toEqual([]);
  });
});

describe("the socket filter (#760)", () => {
  const sockets = (request: TurnRequest): unknown =>
    (buildQueryOptions(request, "/bin/claude", "auto").settings as { sandbox: { network: Record<string, unknown> } })
      .sandbox.network["allowAllUnixSockets"];

  test("a machine that blocks a nested sandbox gets no socket filter, so each command still runs", () => {
    const wall = { area: clone, closed: [vault], readable: [], socketFilter: false };
    expect(sockets(projectRequest({ fileWall: wall }))).toBe(true);
    // With no filter, a socket of the user, such as systemd's, could run a command outside the box.
    const request = projectRequest({
      fileWall: wall,
      environment: { PATH: "/bin", XDG_RUNTIME_DIR: "/run/user/1000" },
    });
    const denied = (
      buildQueryOptions(request, "/bin/claude", "auto").settings as { sandbox: { filesystem: { denyRead: string[] } } }
    ).sandbox.filesystem.denyRead;
    // As root, a command could reach any socket under /run, such as systemd's, so all of it closes.
    for (const folder of ["/run/user/1000", "/run", "/var/run", "/tmp/.X11-unix", join(homedir(), ".docker")])
      expect(denied).toContain(folder);
    expect(denied).toContain(vault);
    // The name server file of many systems lives under /run.
    const readable = (
      buildQueryOptions(request, "/bin/claude", "auto").settings as { sandbox: { filesystem: { allowRead: string[] } } }
    ).sandbox.filesystem.allowRead;
    expect(readable).toContain("/run/systemd/resolve");
  });

  test("macOS keeps its socket filter, which needs no nested sandbox", () => {
    const wall = { area: clone, closed: [vault], readable: [], socketFilter: false };
    const network = (
      fileWallSandbox(wall, { runtimeFolder: null, platform: "darwin" }) as { network: Record<string, unknown> }
    ).network;
    expect(network["allowAllUnixSockets"]).toBeUndefined();
  });

  test("another machine keeps the filter", () => {
    expect(sockets(projectRequest())).toBeUndefined();
    const denied = (
      buildQueryOptions(projectRequest(), "/bin/claude", "auto").settings as {
        sandbox: { filesystem: { denyRead: string[] } };
      }
    ).sandbox.filesystem.denyRead;
    expect(denied).toEqual([vault, "/srv/projects"]);
  });
});

describe("a clone chat reads its project's notes (#774)", () => {
  const project = (): string => join(vault, "Projects", "2025-03-02-1015-example-app");
  const notesWall = (): TurnRequest["fileWall"] => ({
    area: clone,
    closed: [vault, join(project(), "repos")],
    readable: [],
    readOnly: [project()],
    socketFilter: true,
  });
  const filesystem = (platform: NodeJS.Platform): { denyRead: string[]; allowRead: string[]; allowWrite: string[] } =>
    (
      fileWallSandbox(notesWall() ?? { area: clone, closed: [], readable: [], socketFilter: true }, {
        runtimeFolder: null,
        platform,
      }) as { filesystem: { denyRead: string[]; allowRead: string[]; allowWrite: string[] } }
    ).filesystem;

  test("the shell reads the project folder but not `repos/`, and writes only in the clone", () => {
    const linux = filesystem("linux");
    expect(linux.denyRead).toEqual([vault, join(project(), "repos")]);
    expect(linux.allowRead).toEqual([clone, project()]);
    expect(linux.allowWrite).not.toContain(project());
  });

  test("on macOS, `repos/` closes as a glob, since its last matching rule wins and would close the clone", () => {
    expect(filesystem("darwin").denyRead).toEqual([vault, `${join(project(), "repos")}/**`]);
  });

  test("on macOS, each glob character of the path becomes `?`, since no escape is sure to work", () => {
    const odd = join(vault, "Projects", "2025-03-02-1015-a[b]*{c}");
    const sandbox = fileWallSandbox(
      {
        area: join(odd, "repos", "clone-0"),
        closed: [vault, join(odd, "repos")],
        readable: [],
        readOnly: [odd],
        socketFilter: true,
      },
      { runtimeFolder: null, platform: "darwin" },
    ) as { filesystem: { denyRead: string[] } };
    expect(sandbox.filesystem.denyRead[1]).toBe(`${join(vault, "Projects", "2025-03-02-1015-a?b???c?", "repos")}/**`);
  });

  test("a read of a note keeps its mode's path, a write to it is refused, and the other clones stay closed", async () => {
    mkdirSync(join(project(), "repos", "clone-1"), { recursive: true });
    writeFileSync(join(project(), "plan.md"), "");
    const options = buildQueryOptions(projectRequest({ fileWall: notesWall() }), "/bin/claude", "auto");
    expect(await decide(options, "Read", { file_path: "../../plan.md" })).toBeUndefined();
    expect(await decide(options, "Grep", { pattern: "x", path: project(), glob: "*.md" })).toBe("deny");
    expect(await decide(options, "Write", { file_path: "../../plan.md" })).toBe("deny");
    expect(await decide(options, "Edit", { file_path: join(project(), "plan.md") })).toBe("deny");
    expect(await decide(options, "Read", { file_path: "../clone-1/a.ts" })).toBe("deny");
    expect(await decide(options, "Read", { file_path: "src/a.ts" })).toBeUndefined();
    expect(await decide(options, "Read", { file_path: join(vault, "AGENTS.md") })).toBe("deny");
  });

  test("a search of the whole project folder, a Glob too, says how to find a note, and an LS of it passes", async () => {
    mkdirSync(join(project(), "repos", "clone-1"), { recursive: true });
    const options = buildQueryOptions(projectRequest({ fileWall: notesWall() }), "/bin/claude", "auto");
    const reason = async (tool: string, input: Record<string, unknown>): Promise<unknown> => {
      const answer = await wallHook(options)(
        {
          hook_event_name: "PreToolUse",
          tool_name: tool,
          tool_input: input,
          tool_use_id: "t1",
        } as Parameters<HookCallback>[0],
        "t1",
        { signal: new AbortController().signal },
      );
      return (answer as { hookSpecificOutput?: { permissionDecisionReason?: string } }).hookSpecificOutput
        ?.permissionDecisionReason;
    };
    expect(await reason("Grep", { pattern: "x", path: "../.." })).toBe(searchMessage);
    expect(await reason("Glob", { pattern: "../../**/*.md" })).toBe(searchMessage);
    expect(await reason("Read", { file_path: "../clone-1/a.ts" })).toBe(outsideMessage);
    expect(await decide(options, "Glob", { pattern: "../../*.md" })).toBe("deny");
    expect(await decide(options, "Glob", { pattern: "*.md", path: "../.." })).toBe("deny");
    expect(await reason("Glob", { pattern: join(project(), "*.md") })).toBe(searchMessage);
    expect(await decide(options, "LS", { path: "../.." })).toBeUndefined();
    // A tool that Eva does not know, such as an MCP tool, may write: the project folder stays closed to it.
    expect(await decide(options, "mcp__files__write", { path: "../../plan.md" })).toBe("deny");
  });
});
