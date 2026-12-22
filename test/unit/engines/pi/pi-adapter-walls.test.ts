/**
 * Contract tests for the pi adapter on records captured from pi 0.73.1 against a fake model
 * server (test/fixtures/pi/). A live run with a real login is issue #59.
 */
import { isInside } from "../../../../src/shared/path-area.ts";
import { wallTemporaryKey } from "../../../../src/shared/sandboxed-command.ts";
import { chatTemporaryFolder } from "../../../../src/shared/shell-wall-settings.ts";
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { approvalExtensionSource, approvalReasonTitle } from "../../../../src/engines/pi/pi-approval-extension.ts";
import {
  contextExtensionSource,
  contextNoticePrefix,
  projectFolderVariable,
} from "../../../../src/engines/pi/pi-context-extension.ts";
import type { PiProcessStarter } from "../../../../src/engines/pi/pi-process.ts";
import { shellWallVariable, shellWrapExtensionSource } from "../../../../src/engines/pi/pi-shell-wrap-extension.ts";
import { type TurnRequest } from "../../../../src/shared/engine-port.ts";
import { FakePi, loadPiFixture, type PiRecord } from "../../../support/fake-pi.ts";
import { request, engine, drain, folder, usePiFolder } from "./pi-adapter-support.ts";

usePiFolder();

describe("PiEngine", () => {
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
