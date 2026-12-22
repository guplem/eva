import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { readHubClaim } from "../../../../src/core/instance/hub.ts";
import { saveGitHubAccount } from "../../../../src/core/instance/commit-identity.ts";
import { defaultConfig, saveConfig, saveSecrets, type EvaConfig } from "../../../../src/core/settings/home.ts";
import { loadSettings } from "../../../../src/core/settings/settings.ts";
import { startLocalApi, type LocalApi } from "../../../../src/frontends/api/local-api.ts";
import { describeFailure } from "../../../../src/frontends/cli/commands.ts";
import { terminalDeviceApprover } from "../../../../src/frontends/cli/devices.ts";
import { evaCommand } from "../../../../src/frontends/cli/host.ts";
import type { SyncNowState } from "../../../../src/core/vault/vault-upkeep.ts";
import { syncExitCode, updateChannel } from "../../../../src/frontends/cli/local-commands.ts";
import { restartMethodNow } from "../../../../src/frontends/cli/service.ts";
import { exitCodes } from "../../../../src/shared/exit-codes.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { fakeHost, scriptedRunner, type FakeHost } from "../../../support/fake-host.ts";
import { createGitSandbox, gitEnvironment, gitHookTimeoutMs, type GitSandbox } from "../../../support/git-sandbox.ts";
import { run, printed, root, paths, useCommandsHome } from "./commands-support.ts";

useCommandsHome();

describe("with a running Eva", () => {
  let sandbox: GitSandbox;
  let eva: Eva;
  let api: LocalApi;
  let host: FakeHost;

  beforeEach(() => {
    sandbox = createGitSandbox();
    const config: EvaConfig = { ...defaultConfig, vaultPath: sandbox.clone("vault"), machineName: "server" };
    eva = new Eva({
      paths,
      config,
      secrets: { localApiToken: "running-token" },
      engines: [],
      runner: systemProcessRunner,
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
    });
    api = startLocalApi({ eva, port: 0, token: "running-token", extraHosts: [], allowedTailscaleIdentities: [] });
    saveConfig(paths, { ...config, port: Number(new URL(api.url).port) });
    saveSecrets(paths, { localApiToken: "running-token" });
    // This process holds the lock, so setup, which asks the real system, sees Eva run and keeps her port.
    writeFileSync(paths.lock, `${String(process.pid)}\n\nheartbeat\n`);
    host = fakeHost({ isProcessAlive: () => true });
  }, gitHookTimeoutMs);
  afterEach(async () => {
    api.stop();
    await eva.idle();
    eva.stop();
    sandbox.dispose();
  }, gitHookTimeoutMs);

  test("status, projects and work go to the running Eva", async () => {
    expect(await run(host, "status")).toBe(exitCodes.clean);
    expect(printed(host)).toContain("Vault sync");
    expect(printed(host)).toContain(`Running: yes, process ${String(process.pid)}`);
    expect(printed(host)).toContain(`Local page: ${api.url}`);
    // The fake host is no color terminal.
    expect(printed(host)).not.toContain("\u001b[");
    expect(await run(host, "projects")).toBe(exitCodes.clean);
    expect(await run(host, "work", "missing-project", "do it")).toBe(exitCodes.crash);
    // Eva answered, so the refusal needs no hint to start her.
    expect(host.errors.join("")).not.toContain("Is Eva running?");
    expect(host.errors.join("")).not.toContain("{");
  });

  test("a refusal of the token keeps the status and the hint: another Eva may hold the port", async () => {
    saveSecrets(paths, { localApiToken: "token-of-another-eva" });
    expect(await run(host, "status")).toBe(exitCodes.crash);
    expect(host.errors.join("")).toContain("Eva answered 401: ");
    expect(host.errors.join("")).toContain("Is Eva running?");
  });

  test("chat talks to the running Eva until the input ends", async () => {
    const chatting = fakeHost({ isProcessAlive: () => true }, ["/exit"]);
    expect(await run(chatting, "chat")).toBe(exitCodes.clean);
  });

  test("an update that fails in the running Eva exits with a failure, as it does here", async () => {
    const failing = new Eva({
      paths,
      config: loadSettings(paths).config,
      secrets: { localApiToken: "running-token" },
      engines: [],
      runner: systemProcessRunner,
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      updateChannel: {
        kind: "executable",
        check: () => Promise.reject(new Error("The release server did not answer.")),
        apply: () => Promise.reject(new Error("not used")),
      },
    });
    const failingApi = startLocalApi({
      eva: failing,
      port: 0,
      token: "running-token",
      extraHosts: [],
      allowedTailscaleIdentities: [],
    });
    try {
      saveConfig(paths, { ...loadSettings(paths).config, port: Number(new URL(failingApi.url).port) });
      expect(await run(host, "update", "--check")).toBe(exitCodes.crash);
      expect(printed(host)).toContain("The release server did not answer.");
    } finally {
      failingApi.stop();
      failing.stop();
    }
  });

  test("a client command exits as any other command for the same refusal", async () => {
    const refusing = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => Response.json({ error: "The config is invalid.", code: "config_invalid" }, { status: 400 }),
    });
    try {
      saveConfig(paths, { ...loadSettings(paths).config, port: refusing.port ?? 0 });
      const chatting = fakeHost({ isProcessAlive: () => true }, ["/exit"]);
      expect(await run(chatting, "chat")).toBe(exitCodes.badConfig);
      expect(chatting.errors.join("")).toBe("Eva refused the chat: The config is invalid.\n");
    } finally {
      await refusing.stop(true);
    }
  });

  test("chat exits 1, with one line, when Eva drops the event stream", async () => {
    // An Eva that opens the chat, then drops the stream while the person has not typed yet.
    const dropping = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, bunServer) =>
        new URL(request.url).pathname === "/api/events"
          ? bunServer.upgrade(request)
            ? undefined
            : new Response(null, { status: 400 })
          : Response.json({ id: "s1", startFolder: "vault" }, { status: 201 }),
      websocket: {
        open: (socket) => {
          setTimeout(() => {
            socket.close();
          }, 50);
        },
        message: () => undefined,
      },
    });
    try {
      saveConfig(paths, { ...loadSettings(paths).config, port: dropping.port ?? 0 });
      const waiting = fakeHost({
        isProcessAlive: () => true,
        withPrompt: (work) => work(() => new Promise<string>(() => undefined)),
      });
      expect(await run(waiting, "chat")).toBe(exitCodes.crash);
      expect(waiting.errors.join("")).toBe("Eva closed the connection.\n");
    } finally {
      await dropping.stop(true);
    }
  });

  test("open opens this computer's browser with a login link that works once (#407)", async () => {
    const windows = fakeHost({ isProcessAlive: () => true, platform: "win32" });
    expect(await run(windows, "open")).toBe(exitCodes.clean);
    const [command] = windows.commands;
    expect(command?.slice(0, 2)).toEqual(["rundll32.exe", "url.dll,FileProtocolHandler"]);
    const link = new URL(command?.[2] ?? "");
    expect(link.origin).toBe(api.url);
    expect(link.search).toBe("");
    const secret = /^#login=([\w-]+)$/.exec(link.hash)?.[1] ?? "";
    expect(eva.deviceLogins.redeemLoginLink(secret, "this computer, a browser")).toBeString();
    expect(printed(windows)).toContain("Opened Eva in this computer's browser.");
    // The secret shows only when no browser opens.
    expect(printed(windows)).not.toContain(secret);

    const desktop = fakeHost({
      isProcessAlive: () => true,
      environment: { ...gitEnvironment, DISPLAY: ":0" },
    });
    expect(await run(desktop, "open")).toBe(exitCodes.clean);
    expect(desktop.commands[0]?.slice(0, 2)).toEqual(["sh", "-c"]);
    expect(desktop.commands[0]?.[4]).toContain("#login=");
  });

  test("open with no desktop, or a browser that fails, prints the link to open by hand", async () => {
    const server = fakeHost({ isProcessAlive: () => true });
    expect(await run(server, "open")).toBe(exitCodes.clean);
    expect(server.commands).toEqual([]);
    expect(printed(server)).toContain(`${api.url}/#login=`);
    expect(printed(server)).toContain("It works once, for 2 minutes");
    const failing = fakeHost({
      isProcessAlive: () => true,
      platform: "darwin",
      runner: scriptedRunner([], () => ({ exitCode: 1, stderr: "no browser" })),
    });
    expect(await run(failing, "open")).toBe(exitCodes.clean);
    expect(printed(failing)).toContain(`${api.url}/#login=`);
  });

  test("sync, hub, link and update go to the running Eva", async () => {
    expect(await run(host, "sync")).toBe(exitCodes.clean);
    expect(printed(host)).toContain("Vault sync:");
    expect(await run(host, "hub")).toBe(exitCodes.clean);
    expect(printed(host)).toContain("server is now the hub.");
    expect(await run(host, "link")).toBe(exitCodes.clean);
    // The running Eva has no update channel here; main.ts turns the error into exit code 1.
    const failure = await run(host, "update", "--check").then(
      () => null,
      (error: unknown) => error,
    );
    expect(String(failure)).toContain("no update channel");
  });

  test("a sync that fails in the running Eva exits with a failure, as it does here", async () => {
    const vault = loadSettings(paths).config.vaultPath ?? "";
    sandbox.git(vault, "remote", "set-url", "origin", join(vault, "no-such-remote"));
    expect(await run(host, "sync")).toBe(exitCodes.crash);
    expect(printed(host)).toContain("Vault sync: offline");
  });

  test("setup restarts a running Eva when it changed her files, so she uses the new answers", async () => {
    const answering = fakeHost({
      isProcessAlive: () => true,
      environment: { ...gitEnvironment, EVA_TIME_ZONE: "Pacific/Auckland" },
    });
    expect(await run(answering, "setup", "--non-interactive")).toBe(exitCodes.clean);
    expect(printed(answering)).toContain("Restarting Eva, so she uses the new answers.");
    // The same list as on the page, before the restart takes the page away.
    expect(printed(answering)).toContain("Where each step stands");
    // Phone access is off in this test, so a device is optional.
    expect(printed(answering)).toContain("[optional] Your devices: Open Eva's page on your phone.");
  });

  test("a page that does not answer at the end never fails a setup that saved every answer", async () => {
    // The lock says Eva runs, but nothing listens on this port, such as after a slow start. A fixed
    // port could belong to a server of a parallel test file, so the test takes a port that it freed.
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const port = probe.port ?? 0;
    await probe.stop(true);
    saveConfig(paths, { ...loadSettings(paths).config, port });
    const answering = fakeHost({
      isProcessAlive: () => true,
      environment: { ...gitEnvironment, EVA_TIME_ZONE: "Pacific/Auckland", EVA_PORT: String(port) },
    });
    expect(await run(answering, "setup", "--non-interactive")).toBe(exitCodes.clean);
    expect(printed(answering)).toContain("Eva's page did not answer.");
  });

  test("devices allow lets in the browser that shows the code, and never prints its token", async () => {
    eva.deviceLogins.attachApprover(terminalDeviceApprover);
    const request = eva.deviceLogins.request("this computer", "this computer, a browser");
    expect(request.approvers).toEqual(["terminal"]);
    expect(await run(host, "devices", "allow", "ZZZZ")).toBe(exitCodes.badConfig);
    expect(host.errors.join("")).toContain("No device waits with this code.");
    expect(await run(host, "devices", "allow", request.code.toLowerCase())).toBe(exitCodes.clean);
    expect(printed(host)).toContain("Allowed this computer, a browser.");
    const answer = eva.deviceLogins.check(request.id, "this computer");
    expect(answer.state).toBe("allowed");
    expect(printed(host)).not.toContain(answer.state === "allowed" ? answer.token : "no token");
  });

  test("a setting changes through the running Eva, which says whether it needs a restart", async () => {
    expect(await run(host, "settings", "set", "updates.frequency", "weekly")).toBe(exitCodes.clean);
    expect(printed(host)).toContain("Saved updates.frequency in the vault, for every machine. Eva uses it now.");
    expect(await run(host, "settings", "set", "port", "7425")).toBe(exitCodes.clean);
    expect(printed(host)).toContain("Saved port on this machine. Restart Eva to use it.");
  });

  test("a refusal of the running Eva prints its message, with no stack trace", async () => {
    const failure = await run(host, "settings", "set", "port", "5").then(
      () => null,
      (error: unknown) => error,
    );
    const described = describeFailure(failure);
    expect(described.exitCode).toBe(exitCodes.badConfig);
    expect(described.text).not.toContain("Eva stopped on an error");
    expect(described.text).not.toContain("{");
  });
});

describe("syncExitCode", () => {
  const state: SyncNowState = {
    status: "ok",
    lastCommitAt: null,
    lastPushAt: null,
    lastError: null,
    withheldFiles: [],
  };

  test("a busy Eva postpones the sync, which is no failure; no vault is a bad config; other skips fail", () => {
    expect(syncExitCode(state)).toBe(exitCodes.clean);
    // The Assistant runs `eva sync` inside its own turn, where the sync always waits for the turn.
    expect(syncExitCode({ ...state, status: "skipped", skipReason: "assistant_busy" })).toBe(exitCodes.clean);
    expect(syncExitCode({ ...state, status: "skipped", skipReason: "no_vault" })).toBe(exitCodes.badConfig);
    // A vault on another branch, or an older Eva that names no reason.
    expect(syncExitCode({ ...state, status: "skipped" })).toBe(exitCodes.crash);
    expect(syncExitCode({ ...state, status: "offline" })).toBe(exitCodes.crash);
  });
});

describe("with no Eva running", () => {
  test("link needs the running Eva", async () => {
    const host = fakeHost();
    expect(await run(host, "link")).toBe(exitCodes.crash);
    expect(printed(host)).toContain("Eva is not running");
  });

  test("sync and hub need no vault for their answer", async () => {
    const host = fakeHost();
    expect(await run(host, "sync")).toBe(exitCodes.badConfig);
    expect(await run(host, "hub")).toBe(exitCodes.clean);
    expect(printed(host)).toContain("Without a vault, this machine is always the hub.");
  });

  test("sync and hub work on the vault here", async () => {
    const sandbox = createGitSandbox();
    try {
      const vault = sandbox.clone("vault");
      saveConfig(paths, { ...defaultConfig, vaultPath: vault });
      const host = fakeHost({ runner: systemProcessRunner });
      sandbox.write(vault, "note.md", "A note.\n");
      expect(await run(host, "sync")).toBe(exitCodes.clean);
      expect(printed(host)).toContain("Vault sync: ok");
      expect(await run(host, "hub")).toBe(exitCodes.clean);
      expect(readHubClaim(vault)?.machine).toBe("server");
      saveConfig(paths, { ...defaultConfig, vaultPath: join(root, "missing-vault") });
      expect(await run(host, "sync")).toBe(exitCodes.crash);
    } finally {
      sandbox.dispose();
    }
  });

  test("sync here signs the autosave with this Eva's commit identity", async () => {
    const sandbox = createGitSandbox();
    try {
      const vault = sandbox.clone("vault");
      saveConfig(paths, { ...defaultConfig, vaultPath: vault, git: { name: "Example User", email: null } });
      saveGitHubAccount(paths, { id: 1234, login: "example-user", name: "Account Name" });
      sandbox.write(vault, "note.md", "A note.\n");
      expect(await run(fakeHost({ runner: systemProcessRunner }), "sync")).toBe(exitCodes.clean);
      expect(sandbox.git(vault, "log", "-1", "--format=%an <%ae>")).toBe(
        "Example User <1234+example-user@users.noreply.github.com>",
      );
    } finally {
      sandbox.dispose();
    }
  });

  test("settings shows, gets and saves a setting here", async () => {
    const host = fakeHost();
    expect(await run(host, "settings")).toBe(exitCodes.clean);
    expect(printed(host)).toContain("port = 7420");
    expect(await run(host, "settings", "get", "port")).toBe(exitCodes.clean);
    expect(await run(host, "settings", "get", "nothing")).toBe(exitCodes.badConfig);
    expect(await run(host, "settings", "set", "port", "7425")).toBe(exitCodes.clean);
    expect(loadSettings(paths).config.port).toBe(7425);
    expect(printed(host)).toContain("Saved port on this machine.");
  });

  test("update checks and installs from the source checkout here", async () => {
    const answers: Record<string, string> = {
      "rev-parse --abbrev-ref HEAD": "main",
      "symbolic-ref --short refs/remotes/origin/HEAD": "origin/main",
      "rev-list --count HEAD..origin/main": "0",
      "rev-parse --short HEAD": "abc1234",
      "rev-parse --short origin/main": "abc1234",
    };
    const runner = scriptedRunner([], (command) => {
      const key = command.slice(1).join(" ");
      return { stdout: answers[key] ?? "" };
    });
    const host = fakeHost({ runner });
    expect(await run(host, "update", "--check")).toBe(exitCodes.clean);
    expect(printed(host)).toContain("Updates: abc1234 is the latest; checks daily");
  });
});

describe("the host helpers", () => {
  test("the single executable runs itself; a source checkout runs bun with main.ts", () => {
    expect(evaCommand(fakeHost({ standalone: true, execPath: "C:/eva/eva.exe" }))).toEqual(["C:/eva/eva.exe"]);
    expect(evaCommand(fakeHost())).toEqual(["/usr/bin/bun", "/opt/eva/src/main.ts"]);
  });

  test("the restart reads the parent at that moment, so an orphan of a dead supervisor starts a new copy", () => {
    let parent = 4321;
    const host = fakeHost({
      environment: { EVA_SUPERVISED: "4321" },
      isProcessAlive: () => true,
      parentPid: () => parent,
    });
    expect(restartMethodNow(host)).toBe("supervisor");
    // The supervisor died, and another process now has its pid; Eva's new parent is pid 1.
    parent = 1;
    expect(restartMethodNow(host)).toBe("new-copy");
  });
  test("the single executable updates from signed releases, a checkout from git", () => {
    expect(updateChannel(fakeHost({ standalone: true }), {}).kind).toBe("executable");
    expect(updateChannel(fakeHost(), {}).kind).toBe("source");
  });
});
