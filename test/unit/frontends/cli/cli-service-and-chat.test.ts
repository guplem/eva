import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { startLocalApi, type LocalApi } from "../../../../src/frontends/api/local-api.ts";
import { runChat } from "../../../../src/frontends/cli/chat.ts";
import {
  describeProjects,
  describeStatus,
  describeSync,
  requestHub,
  requestStatus,
  requestSettingsChange,
  requestSync,
  requestUpdate,
  startHint,
  startProjectWork,
} from "../../../../src/frontends/cli/client.ts";
import {
  restartMethod,
  serviceName,
  servicePath,
  systemdQuoted,
  systemdUnit,
  windowsOldTaskCommands,
  windowsRunKeyCommand,
  windowsStartNowCommand,
} from "../../../../src/frontends/cli/service.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { createGitSandbox, gitEnvironment, type GitSandbox, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";

describe("service", () => {
  test("the systemd unit restarts on a crash, never on bad settings or a second instance (lesson 89)", () => {
    const unit = systemdUnit({
      executable: ["/usr/bin/bun", "/opt/eva/src/main.ts"],
      instance: "ana",
      path: "/usr/bin:/bin",
      configFolder: undefined,
    });
    expect(unit).toContain('ExecStart="/usr/bin/bun" "/opt/eva/src/main.ts" "--instance" "ana"');
    expect(unit).toContain("Restart=on-failure");
    expect(unit).toContain("RestartPreventExitStatus=2 3");
    expect(unit).toContain('Environment="PATH=/usr/bin:/bin"');
    expect(unit).not.toContain("XDG_CONFIG_HOME");
  });

  test("the systemd unit keeps the install's XDG_CONFIG_HOME, so the service finds the same Evas", () => {
    const unit = systemdUnit({ executable: ["eva"], instance: "ana", path: "/usr/bin", configFolder: "/srv/config" });
    expect(unit).toContain('Environment="XDG_CONFIG_HOME=/srv/config"');
  });

  test("the systemd unit keeps each value with a space whole, such as a WSL PATH", () => {
    const unit = systemdUnit({
      executable: ["/home/a b/.bun/bin/bun", "/home/a b/eva/src/main.ts"],
      instance: "ana",
      path: "/usr/bin:/mnt/c/Program Files/Git/cmd",
      configFolder: "/home/a b/.config",
    });
    expect(unit).toContain('ExecStart="/home/a b/.bun/bin/bun" "/home/a b/eva/src/main.ts" "--instance" "ana"');
    expect(unit).toContain('Environment="PATH=/usr/bin:/mnt/c/Program Files/Git/cmd"');
    expect(unit).toContain('Environment="XDG_CONFIG_HOME=/home/a b/.config"');
  });

  test("a systemd value escapes what systemd reads as a quote, an escape, a specifier or a variable", () => {
    expect(systemdQuoted("a b", "environment")).toBe('"a b"');
    expect(systemdQuoted('say "hi"', "environment")).toBe('"say \\"hi\\""');
    expect(systemdQuoted("C:\\tools", "environment")).toBe('"C:\\\\tools"');
    expect(systemdQuoted("100%", "environment")).toBe('"100%%"');
    expect(systemdQuoted("$HOME", "environment")).toBe('"$HOME"');
    expect(systemdQuoted("100%", "command")).toBe('"100%%"');
    expect(systemdQuoted("$HOME", "command")).toBe('"$$HOME"');
  });

  test("the service PATH drops the folders that only one `bun run` has", () => {
    expect(
      servicePath("/tmp/bun-node-744846f8:/home/u/eva/node_modules/.bin:/home/u/.bun/bin:/usr/bin::/usr/bin"),
    ).toBe("/home/u/.bun/bin:/usr/bin");
  });

  test("after an update, systemd or the Eva supervisor restarts Eva; anywhere else she starts a new copy", () => {
    const alive = (pid: number): boolean => pid === 42;
    expect(restartMethod({ INVOCATION_ID: "abc" }, alive, 1)).toBe("supervisor");
    expect(restartMethod({ EVA_SUPERVISED: "42" }, alive, 42)).toBe("supervisor");
    expect(restartMethod({}, alive, 42)).toBe("new-copy");
  });

  test("an Eva whose supervisor has ended starts a new copy, so an update never leaves her stopped", () => {
    const alive = (pid: number): boolean => pid === 42;
    expect(restartMethod({ EVA_SUPERVISED: "7" }, alive, 7)).toBe("new-copy");
    expect(restartMethod({ EVA_SUPERVISED: "yes" }, alive, 42)).toBe("new-copy");
    // An orphan gets a new parent; another process may now hold the supervisor's old pid.
    expect(restartMethod({ EVA_SUPERVISED: "42" }, alive, 1)).toBe("new-copy");
  });

  test("each Eva on the same machine gets her own service, named after her", () => {
    expect(serviceName(homePaths("/u/.config/eva-ana"))).toBe("eva-ana");
    expect(serviceName(homePaths("/u/.config/eva-eva"))).toBe("eva-eva");
    expect(windowsRunKeyCommand({ executable: ["eva.exe"], instance: "ana" }, "eva-ana", "C:\\Windows")).toContain(
      "Eva-ana",
    );
  });

  test("on Windows, the start at logon needs no administrator, and runs the supervisor with no window (#407)", () => {
    const target = { executable: ["C:\\Program Files\\bun\\bun.exe", "C:\\eva\\src\\main.ts"], instance: "ana" };
    expect(windowsRunKeyCommand(target, "eva-ana", "C:\\Windows")).toEqual([
      "reg",
      "add",
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
      "/v",
      "Eva-ana",
      "/t",
      "REG_SZ",
      "/d",
      '"C:\\Windows\\System32\\conhost.exe" --headless "C:\\Program Files\\bun\\bun.exe" "C:\\eva\\src\\main.ts" supervise --instance ana',
      "/f",
    ]);
  });

  test("on Windows, the start now runs the same command through Start-Process, quoted for PowerShell", () => {
    const target = { executable: ["C:\\it's\\eva.exe"], instance: "ana" };
    const command = windowsStartNowCommand(target, "C:\\Windows");
    expect(command.slice(0, 4)).toEqual(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command"]);
    expect(command[4]).toBe(
      "Start-Process -FilePath 'C:\\Windows\\System32\\conhost.exe' -ArgumentList '--headless \"C:\\it''s\\eva.exe\" supervise --instance ana' -ErrorAction Stop",
    );
  });

  test("an old logon task of the same Eva is found and removed by its name", () => {
    expect(windowsOldTaskCommands("eva-partner")).toEqual({
      query: ["schtasks", "/Query", "/TN", "Eva-partner"],
      remove: ["schtasks", "/Delete", "/TN", "Eva-partner", "/F"],
      run: ["schtasks", "/Run", "/TN", "Eva-partner"],
    });
  });
});

describe("runChat", () => {
  let sandbox: GitSandbox;
  let home: string;
  let eva: Eva;
  let api: LocalApi;
  let vault: string;

  beforeEach(() => {
    sandbox = createGitSandbox();
    vault = sandbox.clone("vault");
    sandbox.write(vault, ".eva/assistant.md", "# You are Eva\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "eva");
    sandbox.git(vault, "push", "-q", "origin", "main");
    home = mkdtempSync(join(tmpdir(), "eva-chat-"));
    eva = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [
        new FakeEngine(async function* (request) {
          if (!request.prompt.endsWith("push it")) {
            yield* FakeEngine.answer(request, "Hi! I am Eva.");
            return;
          }
          const answer = await request.requestApproval({ requestId: "", toolName: "Bash", summary: "git push" });
          yield* FakeEngine.answer(request, `The push was ${answer === "allow" ? "allowed" : "denied"}.`);
        }),
      ],
      runner: { run: () => Promise.resolve({ exitCode: 0, stdout: "", stderr: "" }) },
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      gatherMs: 5,
    });
    api = startLocalApi({ eva, port: 0, token: "chat-token", extraHosts: [], allowedTailscaleIdentities: [] });
  }, gitHookTimeoutMs);
  afterEach(async () => {
    await eva.idle();
    api.stop();
    eva.stop();
    sandbox.dispose();
    rmSync(home, { recursive: true, force: true });
  }, gitHookTimeoutMs);

  test("eva work names the chat that reports back, or says what failed", async () => {
    const options = { baseUrl: api.url, token: "chat-token" };
    const failure: unknown = await startProjectWork(options, {
      projectId: "missing",
      request: "x",
      reportToSessionId: "s1",
    }).catch((caught: unknown) => caught);
    // A refusal reads as Eva's message, with its code, not as a crash with the raw JSON.
    expect(isEvaError(failure, "project_not_found")).toBe(true);
    expect((failure as Error).message).not.toContain("{");
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---
created: 2025-03-02T10:15
repos:
  - ${sandbox.remote}
---
`,
    );
    const started = await startProjectWork(options, {
      projectId: "2025-03-02-1015-example-app",
      request: "fix the bug",
      reportToSessionId: null,
    });
    expect(started).toMatch(/^Started the work in clone clone-0, chat \S+\.$/);
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-coach/AGENTS.md",
      "---\ncreated: 2025-03-02T10:15\ntype: specialist\n---\n# Coach\n",
    );
    const asked = await startProjectWork(options, {
      projectId: "2025-03-02-1015-coach",
      request: "plan the week",
      reportToSessionId: null,
    });
    // A specialist and a general project work in the project folder, with no clone (#703, #768).
    expect(asked).toMatch(/^Started the work in the project folder, chat \S+\.$/);
  });

  test("eva projects filters by status and tag, and shows the tags and the warnings", async () => {
    const options = { baseUrl: api.url, token: "chat-token" };
    sandbox.write(
      vault,
      "Projects/2025-02-01-0900-tax-report/AGENTS.md",
      "---\ncreated: 2025-02-01T09:00\nstatus: active\ntags: [life, money]\n---\n# Taxes\n",
    );
    sandbox.write(vault, "Projects/2024-01-01-0900-photo-sorter/AGENTS.md", "---\ncreated: 2024-01-01T09:00\n---\n");
    expect(await describeProjects(options, "status:active")).toBe(
      "2025-02-01-0900-tax-report  active  Taxes  #life #money",
    );
    expect(await describeProjects(options, "#MONEY")).toStartWith("2025-02-01-0900-tax-report");
    expect(await describeProjects(options, "sorter")).toBe(
      "2024-01-01-0900-photo-sorter  ?  photo-sorter\n  ⚠ status must be active, paused or closed",
    );
    // A project in use says so after its status (#859).
    sandbox.write(
      vault,
      "Projects/2025-03-01-0900-recipes/AGENTS.md",
      "---\ncreated: 2025-03-01T09:00\nstatus: closed\nin-use: true\n---\n# Recipes\n",
    );
    expect(await describeProjects(options, "status:in-use")).toBe("2025-03-01-0900-recipes  closed, in use  Recipes");
  });

  test("status and projects print short text", async () => {
    const before = await describeStatus({ baseUrl: api.url, token: "chat-token" });
    expect(before).toContain("Vault sync: ok");
    expect(before).toMatch(/^All good\nEva \d+\.\d+\.\d+, hub: this machine \(\S+\)/);
    expect(before).toContain("Last turn: none since start");
    // The versions of Claude Code and the other tools show too, as on the Updates page.
    expect(before).toMatch(/\nTools: /);
    const session = eva.chats.createAssistant({ source: "cli" });
    await eva.sessions.send(session.id, "hi");
    // The cache counts show in every status, so a broken prompt cache is visible (lesson 120).
    expect(await describeStatus({ baseUrl: api.url, token: "chat-token" })).toContain(
      "Last turn: 10 in, 5 out, cache 0 read, 0 written",
    );
    expect(await describeProjects({ baseUrl: api.url, token: "chat-token" }, "nothing")).toBe("No project matches.");
    expect(await describeProjects({ baseUrl: api.url, token: "chat-token" }, "")).toBe("No project matches.");
    const error: unknown = await describeStatus({ baseUrl: api.url, token: "wrong" }).catch(
      (caught: unknown) => caught,
    );
    // An answer with no code still reads as an expected failure, so the CLI prints no stack trace.
    expect(isEvaError(error, "request_failed")).toBe(true);
    expect((error as Error).message).toBe(`Eva answered 401: A valid token is required.\n${startHint}`);
  });

  test("update, sync and settings commands go through the running Eva", async () => {
    const options = { baseUrl: api.url, token: "chat-token" };
    const noChannel: unknown = await requestUpdate(options, true).catch((caught: unknown) => caught);
    expect(isEvaError(noChannel, "request_failed")).toBe(true);
    expect((noChannel as Error).message).toBe("This Eva has no update channel.");
    expect(
      isEvaError(await requestUpdate(options, false, "1.0.0").catch((caught: unknown) => caught), "request_failed"),
    ).toBe(true);
    // This Eva's runner fakes git, so the sync names no branch and skips.
    expect(describeSync(await requestSync(options))).toStartWith("Vault sync: skipped");
    expect(await requestHub(options)).toContain("is now the hub.");
    expect((await requestStatus(options)).localUrl).toStartWith("http://127.0.0.1:");
    expect(await requestSettingsChange(options, { updates: { frequency: "weekly" } })).toBe(false);
    expect(await requestSettingsChange(options, { timeZone: "Europe/Madrid" })).toBe(true);
    // The code of Eva's answer comes through, so a bad setting exits as a bad config.
    expect(
      isEvaError(
        await requestSettingsChange(options, { port: 5 }).catch((caught: unknown) => caught),
        "config_invalid",
      ),
    ).toBe(true);
  });

  test("sends each line, prints the answer, and stops at /exit", async () => {
    const lines = ["Hello", "/exit"];
    const output: string[] = [];
    await runChat({
      baseUrl: api.url,
      token: "chat-token",
      mode: "assistant",
      readLine: () => Promise.resolve(lines.shift() ?? null),
      write: (text) => output.push(text),
    });
    expect(output.join("")).toContain("Hi! I am Eva.");
    // The terminal closes the stream itself at /exit: that is no dropped connection.
    expect(output.join("")).not.toContain("Eva closed the connection.");
  });

  test("a refused chat says why in plain words", async () => {
    const failure: unknown = await runChat({
      baseUrl: api.url,
      token: "wrong",
      mode: "assistant",
      readLine: () => Promise.resolve(null),
      write: () => undefined,
    }).catch((caught: unknown) => caught);
    expect(isEvaError(failure, "request_failed")).toBe(true);
    expect((failure as Error).message).toBe(
      `Eva refused the chat: Eva answered 401: A valid token is required.\n${startHint}`,
    );
  });

  test("/rename renames the chat, and a bare /rename shows how to use it (issue 46)", async () => {
    const lines = ["/rename\tTrip plans", "/rename", "/exit"];
    const output: string[] = [];
    await runChat({
      baseUrl: api.url,
      token: "chat-token",
      mode: "assistant",
      readLine: () => Promise.resolve(lines.shift() ?? null),
      write: (text) => output.push(text),
    });
    const text = output.join("");
    expect(text).toContain("The chat is now called Trip plans.");
    expect(text).toContain("Use: /rename <title>");
    expect(eva.sessions.list()[0]?.title).toBe("Trip plans");
  });

  test("an approval is asked in the terminal, with y or n", async () => {
    const lines = ["push it", "y", "push it", "no", "/exit"];
    const output: string[] = [];
    await runChat({
      baseUrl: api.url,
      token: "chat-token",
      mode: "assistant",
      readLine: () => Promise.resolve(lines.shift() ?? null),
      write: (text) => output.push(text),
    });
    const text = output.join("");
    expect(text).toContain("Eva wants to run Bash: git push");
    expect(text).toContain("The push was allowed.");
    expect(text).toContain("The push was denied.");
  });
});
