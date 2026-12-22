import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InstallLock } from "../../../../src/core/engine-install/install-lock.ts";
import { Tools, type ToolsOptions } from "../../../../src/core/engine-install/tools.ts";
import { homePaths } from "../../../../src/core/settings/home.ts";
import type { ProcessResult, ProcessRunner } from "../../../../src/shared/process-runner.ts";

let home: string;
let now: Date;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-tools-"));
  now = new Date("2026-10-14T10:30:00Z");
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function passMinutes(minutes: number): void {
  now = new Date(now.getTime() + minutes * 60_000);
}

/** A runner that gives each command the same answer, and keeps the commands. */
function answering(result: ProcessResult): ProcessRunner & { readonly commands: string[] } {
  const commands: string[] = [];
  return {
    commands,
    run: (command) => {
      commands.push(command.join(" "));
      return Promise.resolve(result);
    },
  };
}

function make(overrides: Partial<ToolsOptions> = {}): Tools {
  const paths = homePaths(home);
  const processEnvironment = { PATH: "/bin", HTTPS_PROXY: "http://proxy.example", SECRET: "hidden" };
  return new Tools({
    paths,
    runner: answering({ exitCode: 0, stdout: "1.2.3\n", stderr: "" }),
    processEnvironment,
    facts: { paths, processEnvironment },
    claudeExecutable: null,
    piExecutable: null,
    engineNames: [],
    toolPlaces: { platform: "linux", userHome: home, standalone: false },
    now: () => now,
    redact: (text) => text,
    lock: new InstallLock(),
    workRuns: () => false,
    voiceModelPath: () => join(home, "no-model.bin"),
    voiceNotesOn: () => false,
    ...overrides,
  });
}

describe("Tools", () => {
  test("names the running install before the running chat, and keeps the lock of the other install", async () => {
    const lock = new InstallLock();
    const tools = make({ lock, workRuns: () => true });
    lock.take();
    expect((await tools.install("gh")).message).toBe("Eva is installing another tool. Try again when it is done.");
    expect(lock.taken).toBe(true);
    lock.release();
    expect((await tools.install("gh")).message).toBe(
      "Eva installs gh when no chat runs a turn. Try again when your chats are done.",
    );
    expect(lock.taken).toBe(false);
  });

  test("a failed install redacts its reason, frees the lock and gives no program", async () => {
    const lock = new InstallLock();
    const tools = make({
      lock,
      runner: answering({ exitCode: 1, stdout: "", stderr: "bad key-value-here" }),
      redact: (text) => text.replaceAll("key-value-here", "[redacted]"),
    });
    const result = await tools.install("claude");
    expect(result.ok).toBe(false);
    expect(result.message).toContain("[redacted]");
    expect(lock.taken).toBe(false);
    expect(tools.programOf("claude")).toBeNull();
    expect(tools.newEngines()).toEqual([]);
  });

  test("the installers get the proxy, and no unknown variable of the environment", () => {
    const { environment, platform, homeFolder } = make().installInputs();
    expect(environment["HTTPS_PROXY"]).toBe("http://proxy.example");
    expect(environment["SECRET"]).toBeUndefined();
    expect({ platform, homeFolder }).toEqual({ platform: "linux", homeFolder: home });
  });

  test("asks uv again only after a minute", async () => {
    const runner = answering({ exitCode: 0, stdout: "uv 1.0\n", stderr: "" });
    const tools = make({ runner });
    const asked = tools.uvRuns();
    // The two calls share the answer that is still on its way.
    expect(tools.uvRuns()).toBe(asked);
    expect(await asked).toBe(true);
    const commands = runner.commands.length;
    passMinutes(2);
    await tools.uvRuns();
    expect(runner.commands.length).toBeGreaterThan(commands);
  });

  test("keeps a latest version for an hour, and a failure for 10 minutes", async () => {
    let requests = 0;
    let answers = true;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => {
        requests++;
        return answers ? Response.json({ version: "2.0.0", tag_name: "v2.0.0" }) : new Response("", { status: 500 });
      },
    });
    const base = `http://127.0.0.1:${String(server.port)}`;
    const tools = make({ latestSources: { npmBaseUrl: base, githubApiBaseUrl: base } });
    try {
      expect(await tools.latest()).toEqual([
        { program: "claude", latest: "2.0.0" },
        { program: "pi", latest: "2.0.0" },
        { program: "uv", latest: "2.0.0" },
        { program: "gh", latest: "2.0.0" },
      ]);
      passMinutes(59);
      await tools.latest();
      expect(requests).toBe(4);
      answers = false;
      passMinutes(1);
      expect((await tools.latest())[0]?.latest).toBeNull();
      expect(requests).toBe(8);
      passMinutes(9);
      await tools.latest();
      expect(requests).toBe(8);
      passMinutes(1);
      await tools.latest();
      expect(requests).toBe(12);
    } finally {
      await server.stop(true);
    }
  });
});
