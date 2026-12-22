/**
 * Contract tests for the Claude Code adapter on SDK messages captured from Claude Agent SDK
 * 0.3.300 and claude 2.1.286 against the demo vault (test/fixtures/claude-code/, made by
 * scripts/capture-claude-fixtures.ts). The background-subagent capture comes from claude 2.1.302,
 * and the streamed-answer capture from claude 2.1.310.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, resolve, win32 } from "node:path";
import {
  buildQueryOptions,
  hiddenInstructionPatterns,
} from "../../../../src/engines/claude-code/claude-code-adapter.ts";
import { request } from "./claude-code-adapter-support.ts";

/**
 * A folder of this machine as `hiddenInstructionPatterns` writes it, for paths with no glob
 * character: slashes, any drive letter, and on Windows both cases of each letter.
 */
function asPattern(folder: string): string {
  const plain = folder
    .replaceAll("\\", "/")
    .replace(/^[A-Za-z]:/, "?:")
    .replace(/\/$/, "");
  return process.platform === "win32"
    ? plain.replace(/[A-Za-z]/g, (letter) => `[${letter.toLowerCase()}${letter.toUpperCase()}]`)
    : plain;
}

describe("buildQueryOptions", () => {
  test("Assistant mode: Eva's text replaces the Claude Code prompt, no hooks, the vault plugin", () => {
    const options = buildQueryOptions(request(), "/bin/claude");
    expect(options).toMatchObject({
      cwd: "/demo-vault",
      pathToClaudeCodeExecutable: "/bin/claude",
      sessionId: "session-1",
      systemPrompt: "You are Eva.",
      settingSources: ["user", "project"],
      settings: { disableAllHooks: true },
      plugins: [{ type: "local", path: "/demo-vault/.eva" }],
      env: { PATH: "/bin" },
    });
    expect(options.model).toBe("opus");
    expect(options.resume).toBeUndefined();
  });

  test("Assistant mode: Eva's ask rules beat a person's own allow rules and auto mode (issues #51, #428)", () => {
    const server = { command: "uvx", args: [], environment: {} };
    const options = buildQueryOptions(request({ mcpServers: { google: server } }), "/bin/claude");
    // An "ask" rule wins over any "allow" rule, so every such call reaches canUseTool and Eva's approval.
    expect(options.settings).toEqual({
      disableAllHooks: true,
      autoMemoryEnabled: false,
      permissions: { ask: ["Bash", "Edit(./.eva/**)", "mcp__google"] },
    });
  });

  test("Assistant mode: Claude Code's auto-memory is off, so a fact lands in the vault (issue #68)", () => {
    const options = buildQueryOptions(request(), "/bin/claude");
    // The memory folder is on one machine, outside git: no other machine would see the fact.
    expect(options.settings).toMatchObject({ autoMemoryEnabled: false });
  });

  test("Project mode: the harness's own prompt and setting sources, with no Eva text", () => {
    const options = buildQueryOptions(
      request({ mode: "project", appendSystemPrompt: null, pluginFolders: [], startFolder: "/clone" }),
      "/bin/claude",
    );
    expect(options.systemPrompt).toEqual({ type: "preset", preset: "claude_code" });
    expect(options.settingSources).toEqual(["user", "project", "local"]);
    expect(options.settings).toBeUndefined();
    expect(options.plugins).toEqual([]);
  });

  test("Project mode hides each instruction file above the project folder, such as the vault's map (#702)", () => {
    const options = buildQueryOptions(
      request({
        mode: "project",
        appendSystemPrompt: null,
        pluginFolders: [],
        startFolder: "/vault/Projects/2026-01-01-0000-example-app/repos/clone-0",
        projectFolder: "/vault/Projects/2026-01-01-0000-example-app",
      }),
      "/bin/claude",
    );
    const names = ["CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md", "AGENTS.md", ".claude/AGENTS.md"];
    // On Windows, `/vault` resolves to a path on the current drive.
    const filesOf = (folder: string): string[] => [
      ...names.map((name) => `${asPattern(resolve(folder))}/${name}`),
      `${asPattern(resolve(folder))}/.claude/rules/**`,
    ];
    expect(options.settings).toEqual({
      claudeMdExcludes: [...filesOf("/vault/Projects"), ...filesOf("/vault"), ...filesOf("/")],
    });
    // The project's own files and the person's user-level CLAUDE.md stay loaded.
    expect(options.settingSources).toEqual(["user", "project", "local"]);
  });

  test("the patterns never reach the person's user-level CLAUDE.md, beside the vault in Eva's folder", () => {
    // Eva's layout: `<home>/vault/` and `<home>/engines/claude/`, the config folder of Claude Code.
    const patterns = hiddenInstructionPatterns("/eva-home/vault/Projects/example-app", posix);
    const userFile = "/eva-home/engines/claude/CLAUDE.md";
    expect(patterns.some((pattern) => userFile.startsWith(pattern.replace(/\*\*$/, "")))).toBe(false);
    expect(patterns).not.toContain(userFile);
  });

  test("a glob character in a folder name becomes `?`, because Claude Code turns a backslash into a slash", () => {
    const patterns = hiddenInstructionPatterns("/srv/a (b)/[c]/{d}*?!+@/vault/Projects/example-app", posix);
    expect(patterns).toContain("/srv/a ?b?/?c?/?d??????/vault/AGENTS.md");
    expect(patterns.some((pattern) => pattern.includes("example-app"))).toBe(false);
  });

  test("a Windows folder gives slashes, any drive letter, and both cases of each letter, since picomatch matches case", () => {
    const patterns = hiddenInstructionPatterns("D:\\Data\\Example\\vault\\Projects\\example-app", win32);
    expect(patterns).toContain("?:/[dD][aA][tT][aA]/[eE][xX][aA][mM][pP][lL][eE]/[vV][aA][uU][lL][tT]/AGENTS.md");
    expect(patterns).toContain("?:/AGENTS.md");
    expect(patterns.every((pattern) => !pattern.includes("\\"))).toBe(true);
  });

  test("a project folder behind a link also hides the files above its real path", () => {
    const root = mkdtempSync(join(tmpdir(), "eva-real-"));
    try {
      const real = join(root, "real", "Projects", "example-app");
      mkdirSync(real, { recursive: true });
      // A junction needs no admin rights on Windows.
      symlinkSync(join(root, "real"), join(root, "link"), process.platform === "win32" ? "junction" : "dir");
      const patterns = hiddenInstructionPatterns(join(root, "link", "Projects", "example-app"));
      expect(patterns).toContain(`${asPattern(join(root, "link"))}/AGENTS.md`);
      expect(patterns).toContain(`${asPattern(realpathSync(join(root, "real")))}/AGENTS.md`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a specialist chat turns off the folder's hooks and Claude Code's own memory, and keeps its settings (#703)", () => {
    const projectFolder = "/demo-vault/Projects/2025-03-02-1015-coach";
    const options = buildQueryOptions(
      request({
        mode: "project",
        appendSystemPrompt: null,
        pluginFolders: [],
        startFolder: projectFolder,
        projectFolder,
        harnessMemory: false,
        folderHooks: false,
      }),
      "/bin/claude",
    );
    expect(options.settings).toEqual({
      claudeMdExcludes: hiddenInstructionPatterns(projectFolder),
      disableAllHooks: true,
      autoMemoryEnabled: false,
    });
    expect(options.settingSources).toEqual(["user", "project", "local"]);
    expect(options.systemPrompt).toEqual({ type: "preset", preset: "claude_code" });
  });

  test("Project mode on an untrusted clone turns off its hooks, its settings and its project MCP servers", () => {
    const options = buildQueryOptions(
      request({ mode: "project", appendSystemPrompt: null, trusted: false }),
      "/bin/claude",
    );
    expect(options.settings).toEqual({ disableAllHooks: true });
    expect(options.strictMcpConfig).toBe(true);
    // The clone's own settings could allow every tool and skip the approval.
    expect(options.settingSources).toEqual(["user"]);
  });

  test("Project mode on an untrusted clone still reads its instruction files, outermost first (issue #535)", () => {
    const root = mkdtempSync(join(tmpdir(), "eva-instructions-"));
    try {
      const clone = join(root, "Projects", "2026-01-01-0000-example-app", "repos", "example-app-1");
      mkdirSync(clone, { recursive: true });
      writeFileSync(join(root, "Projects", "2026-01-01-0000-example-app", "AGENTS.md"), "Project rule.");
      writeFileSync(join(clone, "AGENTS.md"), "Clone rule.");
      const options = buildQueryOptions(
        request({ mode: "project", appendSystemPrompt: null, trusted: false, startFolder: clone }),
        "/bin/claude",
      );
      const systemPrompt = options.systemPrompt as { type: string; preset: string; append: string };
      expect(systemPrompt).toMatchObject({ type: "preset", preset: "claude_code" });
      expect(systemPrompt.append.indexOf("Project rule.")).toBeGreaterThan(-1);
      expect(systemPrompt.append.indexOf("Clone rule.")).toBeGreaterThan(systemPrompt.append.indexOf("Project rule."));
      expect(systemPrompt.append).toContain(join(clone, "AGENTS.md"));
      expect(options.settingSources).toEqual(["user"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an untrusted clone reads no instruction file above its project folder (#702)", () => {
    const root = mkdtempSync(join(tmpdir(), "eva-instructions-"));
    try {
      const projectFolder = join(root, "Projects", "2026-01-01-0000-example-app");
      const clone = join(projectFolder, "repos", "clone-0");
      mkdirSync(clone, { recursive: true });
      writeFileSync(join(root, "AGENTS.md"), "Vault map.");
      writeFileSync(join(root, "CLAUDE.md"), "Vault Claude rule.");
      writeFileSync(join(projectFolder, "AGENTS.md"), "Project rule.");
      const options = buildQueryOptions(
        request({ mode: "project", appendSystemPrompt: null, trusted: false, startFolder: clone, projectFolder }),
        "/bin/claude",
      );
      const { append } = options.systemPrompt as { append: string };
      expect(append).toContain("Project rule.");
      // A hidden CLAUDE.md above no longer hides the project's AGENTS.md, as Claude Code's exclusion does.
      expect(append).not.toContain("Vault map.");
      expect(append).not.toContain("Vault Claude rule.");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an untrusted clone's AGENTS.md is skipped when a CLAUDE.md exists, as Claude Code does", () => {
    const root = mkdtempSync(join(tmpdir(), "eva-instructions-"));
    try {
      const clone = join(root, "repos", "example-app-1");
      mkdirSync(join(clone, ".claude"), { recursive: true });
      writeFileSync(join(root, "CLAUDE.md"), "Outer Claude rule.");
      writeFileSync(join(clone, ".claude", "CLAUDE.md"), "Inner Claude rule.");
      writeFileSync(join(clone, "AGENTS.md"), "Clone rule.");
      const options = buildQueryOptions(
        request({ mode: "project", appendSystemPrompt: null, trusted: false, startFolder: clone }),
        "/bin/claude",
      );
      const { append } = options.systemPrompt as { append: string };
      expect(append).toContain("Outer Claude rule.");
      expect(append).toContain("Inner Claude rule.");
      expect(append).not.toContain("Clone rule.");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an untrusted clone with no instruction file gets the plain Claude Code prompt", () => {
    const root = mkdtempSync(join(tmpdir(), "eva-instructions-"));
    try {
      const options = buildQueryOptions(
        request({ mode: "project", appendSystemPrompt: null, trusted: false, startFolder: root }),
        "/bin/claude",
      );
      expect(options.systemPrompt).toEqual({ type: "preset", preset: "claude_code" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("A model call: the caller's prompt alone, with no tools, no settings and no saved session", () => {
    const options = buildQueryOptions(
      request({ mode: "model-call", appendSystemPrompt: "Name chats.", pluginFolders: [], trusted: false }),
      "/bin/claude",
    );
    expect(options).toMatchObject({
      systemPrompt: "Name chats.",
      tools: [],
      settingSources: [],
      persistSession: false,
      strictMcpConfig: true,
      settings: { disableAllHooks: true, autoMemoryEnabled: false },
    });
  });

  test("continue resumes the session; fork resumes at a message into a new session", () => {
    expect(buildQueryOptions(request({ history: { kind: "continue", engineSessionId: "s1" } }), "c")).toMatchObject({
      resume: "s1",
    });
    const fork = buildQueryOptions(
      request({ history: { kind: "fork", fromEngineSessionId: "s1", atMessageId: "m3" } }),
      "c",
    );
    expect(fork).toMatchObject({ resume: "s1", resumeSessionAt: "m3", forkSession: true });
    expect(fork.sessionId).toBeUndefined();
  });

  test("Eva's MCP servers become stdio servers with their own environment", () => {
    const options = buildQueryOptions(
      request({ mcpServers: { google: { command: "uvx", args: ["workspace-mcp==2.1.0"], environment: { A: "1" } } } }),
      "/bin/claude",
    );
    expect(options.mcpServers).toEqual({
      google: { type: "stdio", command: "uvx", args: ["workspace-mcp==2.1.0"], env: { A: "1" } },
    });
    expect(buildQueryOptions(request(), "/bin/claude")).not.toHaveProperty("mcpServers");
  });

  test("each tier goes to Claude Code as its alias, so Claude Code runs the newest model of it (#550)", () => {
    expect(buildQueryOptions(request({ model: "haiku" }), "c").model).toBe("haiku");
  });

  test("the chat's effort goes to Claude Code, and no effort keeps Claude Code's own (#419, #550)", () => {
    expect(buildQueryOptions(request(), "c")).not.toHaveProperty("effort");
    expect(buildQueryOptions(request({ effort: "xhigh" }), "c").effort).toBe("xhigh");
  });

  test("Assistant and Project mode stream the text; a model call has no front end to stream to (issue 117)", () => {
    expect(buildQueryOptions(request(), "c").includePartialMessages).toBe(true);
    expect(buildQueryOptions(request({ mode: "project", appendSystemPrompt: null }), "c").includePartialMessages).toBe(
      true,
    );
    expect(buildQueryOptions(request({ mode: "model-call" }), "c").includePartialMessages).toBeUndefined();
  });

  test("Assistant and Project chats start in auto mode by default", () => {
    expect(buildQueryOptions(request(), "c").permissionMode).toBe("auto");
    const project = buildQueryOptions(request({ mode: "project", appendSystemPrompt: null }), "c");
    expect(project.permissionMode).toBe("auto");
    expect(project.allowDangerouslySkipPermissions).toBeUndefined();
  });

  test("the bypass setting skips every permission check in Assistant and trusted Project chats", () => {
    for (const mode of ["assistant", "project"] as const) {
      const options = buildQueryOptions(request({ mode }), "c", "bypassPermissions");
      expect(options).toMatchObject({ permissionMode: "bypassPermissions", allowDangerouslySkipPermissions: true });
    }
  });

  test("the bypass setting keeps the ask rules of an Assistant chat, so the levels still hold (#914)", () => {
    const options = buildQueryOptions(request(), "c", "bypassPermissions");
    expect(options.permissionMode).toBe("bypassPermissions");
    const settings = options.settings as { permissions: { ask: string[] } };
    expect(settings.permissions.ask).toContain("Bash");
  });

  test("an untrusted clone stays in auto mode, even with the bypass setting", () => {
    const options = buildQueryOptions(request({ mode: "project", trusted: false }), "c", "bypassPermissions");
    expect(options.permissionMode).toBe("auto");
    expect(options.allowDangerouslySkipPermissions).toBeUndefined();
  });

  test("a model call gets no permission mode: it has no tools", () => {
    const options = buildQueryOptions(request({ mode: "model-call" }), "c", "bypassPermissions");
    expect(options.permissionMode).toBeUndefined();
    expect(options.allowDangerouslySkipPermissions).toBeUndefined();
  });
});
