import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultConfig, saveConfig, saveSecrets } from "../../../../src/core/settings/home.ts";
import { loadSettings } from "../../../../src/core/settings/settings.ts";
import { runCli, shownPairingCode } from "../../../../src/frontends/cli/commands.ts";
import { exitCodes } from "../../../../src/shared/exit-codes.ts";
import type { LongProcessStarter } from "../../../../src/shared/long-process.ts";
import { fakeHost, scriptedRunner } from "../../../support/fake-host.ts";
import { fakeTray } from "../../../support/fake-tray.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import { noWiring, run, inRoot, printed, root, paths, useCommandsHome } from "./commands-support.ts";

useCommandsHome();

async function waitFor(condition: () => boolean): Promise<void> {
  for (let round = 0; round < 500 && !condition(); round += 1) await Bun.sleep(10);
  expect(condition()).toBe(true);
}

/** Eva under the supervisor: each start ends with the next code of `exits`, then she runs until a stop. */
function heldEva(exits: number[] = []): {
  start: LongProcessStarter;
  exit: (code: number) => void;
  starts: () => number;
} {
  let starts = 0;
  let exit: (code: number) => void = () => undefined;
  const start: LongProcessStarter = () => {
    starts += 1;
    const next = exits.shift();
    const exited = next === undefined ? Promise.withResolvers<number>() : null;
    if (exited !== null) exit = exited.resolve;
    const ended = exited?.promise ?? Promise.resolve(next ?? 0);
    return {
      exited: ended,
      // As on Windows: a stop only waits, and the hard stop ends a child that did not stop.
      stop: async () => {
        await Promise.race([ended, Bun.sleep(50)]);
        exited?.resolve(1);
      },
    };
  };
  return { start, exit: (code) => exit(code), starts: () => starts };
}

describe("service install and supervise", () => {
  test("on Linux, writes the systemd unit, starts it, and turns linger on", async () => {
    const userHome = join(root, "user");
    const host = fakeHost({ userHome });
    expect(await run(host, "service", "install")).toBe(exitCodes.clean);
    const unit = readFileSync(join(userHome, ".config", "systemd", "user", "eva-test.service"), "utf-8");
    expect(unit).toContain('ExecStart="/usr/bin/bun" "/opt/eva/src/main.ts" "--instance" "test"');
    // A Windows test runner's temporary folder holds backslashes, which the unit escapes.
    expect(unit).toContain(`Environment="XDG_CONFIG_HOME=${root.replaceAll("\\", "\\\\")}"`);
    expect(host.commands.map((command) => command.join(" "))).toEqual([
      "systemctl --user daemon-reload",
      "systemctl --user enable --now eva-test.service",
      "loginctl enable-linger",
    ]);
    expect(printed(host)).toContain("Eva keeps running when you log out.");
  });

  test("on Linux, a failed step stops the install, and a failed linger says what to run", async () => {
    const userHome = join(root, "user");
    const failing = fakeHost({
      userHome,
      runner: scriptedRunner([], (command) => (command[2] === "enable" ? { exitCode: 1, stderr: "no bus" } : {})),
    });
    expect(await run(failing, "service", "install")).toBe(exitCodes.crash);
    expect(printed(failing)).toContain("failed: no bus");
    const noLinger = fakeHost({
      userHome,
      runner: scriptedRunner([], (command) => (command[0] === "loginctl" ? { exitCode: 1, stderr: "denied" } : {})),
    });
    expect(await run(noLinger, "service", "install")).toBe(exitCodes.clean);
    expect(printed(noLinger)).toContain("sudo loginctl enable-linger example");
  });

  test("on Windows, saves a start at logon with no administrator, and starts Eva now with no window (#407)", async () => {
    // No old logon task: schtasks /Query fails.
    const commands: string[][] = [];
    const host = fakeHost({
      platform: "win32",
      environment: { ...gitEnvironment, SystemRoot: "C:\\Windows" },
      runner: scriptedRunner(commands, (command) =>
        command[1] === "/Query" ? { exitCode: 1, stderr: "not found" } : {},
      ),
    });
    expect(await run(host, "service", "install")).toBe(exitCodes.clean);
    expect(commands.map((command) => command.slice(0, 2))).toEqual([
      ["schtasks", "/Query"],
      ["reg", "add"],
      ["powershell.exe", "-NoProfile"],
    ]);
    expect(commands[1]?.[8]).toContain('"C:\\Windows\\System32\\conhost.exe" --headless');
    expect(printed(host)).toContain("Eva now starts when you log in, and she runs now.");
    expect(printed(host)).not.toContain("administrator");
  });

  test("on Windows, an old logon task is replaced, or kept when only an administrator can remove it", async () => {
    const replaced = fakeHost({ platform: "win32" });
    expect(await run(replaced, "service", "install")).toBe(exitCodes.clean);
    expect(replaced.commands.map((command) => command.slice(0, 2))).toEqual([
      ["schtasks", "/Query"],
      ["schtasks", "/Delete"],
      ["reg", "add"],
      ["powershell.exe", "-NoProfile"],
    ]);
    const keptCommands: string[][] = [];
    const kept = fakeHost({
      platform: "win32",
      runner: scriptedRunner(keptCommands, (command) =>
        command[1] === "/Delete" ? { exitCode: 1, stderr: "denied" } : {},
      ),
    });
    expect(await run(kept, "service", "install")).toBe(exitCodes.clean);
    expect(keptCommands.map((command) => command.slice(0, 2))).toEqual([
      ["schtasks", "/Query"],
      ["schtasks", "/Delete"],
      ["schtasks", "/Run"],
    ]);
    expect(printed(kept)).toContain("Eva starts when you log in, with her scheduled task.");
  });

  test("on Windows, a refused start at logon says so, and a running Eva keeps running", async () => {
    const noTask = (command: readonly string[]): { exitCode: number } | undefined =>
      command[1] === "/Query" ? { exitCode: 1 } : undefined;
    const refused = fakeHost({
      platform: "win32",
      runner: scriptedRunner([], (command) =>
        command[0] === "reg" ? { exitCode: 1, stderr: "denied" } : noTask(command),
      ),
    });
    expect(await run(refused, "service", "install")).toBe(exitCodes.crash);
    expect(printed(refused)).toContain("Windows did not save the start at logon: denied");
    writeFileSync(paths.lock, "999999");
    const running = fakeHost({ platform: "win32", isProcessAlive: () => true, runner: scriptedRunner([], noTask) });
    expect(await run(running, "service", "install")).toBe(exitCodes.clean);
    expect(printed(running)).toContain("she already runs");
    expect(running.commands.map((command) => command[0])).not.toContain("powershell.exe");
    rmSync(paths.lock, { force: true });
    const notStarted = fakeHost({
      platform: "win32",
      runner: scriptedRunner([], (command) =>
        command[0] === "powershell.exe" ? { exitCode: 1, stderr: "busy" } : noTask(command),
      ),
    });
    expect(await run(notStarted, "service", "install")).toBe(exitCodes.clean);
    expect(printed(notStarted)).toContain("She did not start now: busy");
  });

  test("on Windows, supervise shows the tray icon, and its menu opens, restarts and quits Eva (#457)", async () => {
    const tray = fakeTray();
    const eva = heldEva();
    const restarts: string[] = [];
    const api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname;
        if (path === "/api/restart") {
          restarts.push(path);
          // Eva stops by herself, as after the Restart button of her page.
          eva.exit(exitCodes.update);
          return Response.json({ restarting: true }, { status: 202 });
        }
        if (path === "/api/approvals") return Response.json([{ id: "a" }]);
        if (path === "/api/devices/link") return Response.json({ secret: "s", expiresAt: "later" });
        return Response.json({ problems: [], busySessionIds: [], chatBlocker: null });
      },
    });
    try {
      const vault = join(root, "vault");
      mkdirSync(vault);
      saveConfig(paths, { ...loadSettings(paths).config, port: api.port ?? 0, vaultPath: vault });
      saveSecrets(paths, { localApiToken: "test-token" });
      writeFileSync(paths.lock, "999999");
      const host = fakeHost({
        platform: "win32",
        environment: { ...gitEnvironment, SystemRoot: "C:\\Windows" },
        isProcessAlive: () => true,
        sleep: (ms) => Bun.sleep(Math.min(ms, 10)),
      });
      const done = runCli(["--instance", "test", "supervise"], inRoot(host), {
        ...noWiring,
        startLongProcess: eva.start,
        startLineProcess: tray.start,
      });
      await waitFor(() => tray.faces().includes("firm"));
      expect(tray.command[0]).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
      expect(tray.faces()[0]).toBe("listening");
      tray.choose("open");
      await waitFor(() => host.commands.some((command) => command[0] === "rundll32.exe"));
      expect(host.commands.find((command) => command[0] === "rundll32.exe")?.[2]).toContain("/#login=s");
      tray.choose("vault");
      await waitFor(() => host.commands.some((command) => command[0] === "explorer.exe"));
      expect(host.commands.find((command) => command[0] === "explorer.exe")).toEqual(["explorer.exe", vault]);
      tray.choose("restart");
      await waitFor(() => eva.starts() === 2);
      await waitFor(() => restarts.length === 1);
      tray.choose("quit");
      expect(await done).toBe(exitCodes.clean);
      await waitFor(() => restarts.length === 2);
      expect(eva.starts()).toBe(2);
      expect(tray.closed()).toBe(true);
    } finally {
      await api.stop(true);
      rmSync(paths.lock, { force: true });
    }
  });

  test("on Windows, the icon stays after Eva stops for good, and Restart Eva starts her again", async () => {
    const tray = fakeTray();
    const eva = heldEva([exitCodes.badConfig]);
    const host = fakeHost({ platform: "win32", sleep: (ms) => Bun.sleep(Math.min(ms, 10)) });
    const done = runCli(["--instance", "test", "supervise"], inRoot(host), {
      ...noWiring,
      startLongProcess: eva.start,
      startLineProcess: tray.start,
    });
    await waitFor(() => tray.faces().includes("error"));
    expect(tray.closed()).toBe(false);
    tray.choose("restart");
    await waitFor(() => eva.starts() === 2);
    for (const handler of host.stopHandlers) handler();
    expect(await done).toBe(exitCodes.clean);
    expect(tray.closed()).toBe(true);
  });

  test("on Windows, after Eva stops for good, Quit Eva ends the supervisor and its icon", async () => {
    const tray = fakeTray();
    const host = fakeHost({ platform: "win32", sleep: (ms) => Bun.sleep(Math.min(ms, 10)) });
    const done = runCli(["--instance", "test", "supervise"], inRoot(host), {
      ...noWiring,
      startLongProcess: heldEva([exitCodes.clean]).start,
      startLineProcess: tray.start,
    });
    await waitFor(() => tray.faces().includes("asleep"));
    tray.choose("vault");
    await waitFor(() => printed(host).includes("Eva has no vault folder to open."));
    expect(host.commands.some((command) => command[0] === "explorer.exe")).toBe(false);
    tray.choose("quit");
    expect(await done).toBe(exitCodes.clean);
    expect(tray.closed()).toBe(true);
  });

  test("on Windows, an icon that ends while Eva is stopped ends the supervisor", async () => {
    const tray = fakeTray();
    const host = fakeHost({ platform: "win32", sleep: (ms) => Bun.sleep(Math.min(ms, 10)) });
    const done = runCli(["--instance", "test", "supervise"], inRoot(host), {
      ...noWiring,
      startLongProcess: heldEva([exitCodes.badConfig]).start,
      startLineProcess: tray.start,
    });
    await waitFor(() => tray.faces().includes("error"));
    tray.end("the script failed");
    expect(await done).toBe(exitCodes.badConfig);
  });

  test("on Windows, with no icon left, a stop for good ends the supervisor: nobody could restart Eva", async () => {
    const tray = fakeTray();
    const eva = heldEva();
    const host = fakeHost({ platform: "win32", sleep: (ms) => Bun.sleep(Math.min(ms, 10)) });
    const done = runCli(["--instance", "test", "supervise"], inRoot(host), {
      ...noWiring,
      startLongProcess: eva.start,
      startLineProcess: tray.start,
    });
    await waitFor(() => eva.starts() === 1);
    tray.end("the script failed");
    await Bun.sleep(20);
    eva.exit(exitCodes.badConfig);
    expect(await done).toBe(exitCodes.badConfig);
  });

  test("on Windows, a second copy of the same Eva ends its supervisor and its icon", async () => {
    const tray = fakeTray();
    const host = fakeHost({ platform: "win32", sleep: (ms) => Bun.sleep(Math.min(ms, 10)) });
    const done = runCli(["--instance", "test", "supervise"], inRoot(host), {
      ...noWiring,
      startLongProcess: heldEva([exitCodes.secondInstance]).start,
      startLineProcess: tray.start,
    });
    expect(await done).toBe(exitCodes.secondInstance);
    expect(tray.closed()).toBe(true);
  });

  test("supervise runs Eva with this home, and a stop signal ends it", async () => {
    const started: string[][] = [];
    let exit: (code: number) => void = () => undefined;
    const start: LongProcessStarter = (command) => {
      started.push([...command]);
      return {
        exited: new Promise<number>((resolve) => {
          exit = resolve;
        }),
        stop: () => {
          exit(0);
          return Promise.resolve();
        },
      };
    };
    const host = fakeHost();
    const done = runCli(["--instance", "test", "supervise"], inRoot(host), { ...noWiring, startLongProcess: start });
    for (let round = 0; round < 100 && started.length === 0; round += 1) await Bun.sleep(5);
    expect(started[0]).toEqual(["/usr/bin/bun", "/opt/eva/src/main.ts", "--instance", "test"]);
    for (const handler of host.stopHandlers) handler();
    expect(await done).toBe(exitCodes.clean);
  });
});

describe("eva shell-sandbox (#759)", () => {
  test("runs the wrapper with no instance and no question, and exits with the command's code", async () => {
    const host = fakeHost();
    const calls: [string, string, string][] = [];
    const code = await runCli(["shell-sandbox", "/srv/eva/wall.json", "/srv/vault/clone", "ls -v"], inRoot(host), {
      ...noWiring,
      shellSandbox: (wallFile, folder, command) => {
        calls.push([wallFile, folder, command]);
        return Promise.resolve(42);
      },
    });
    expect(code).toBe(42);
    expect(calls).toEqual([["/srv/eva/wall.json", "/srv/vault/clone", "ls -v"]]);
    // The command's own output is all that pi reads.
    expect(printed(host)).toBe("");
  });
});

describe("the pairing code of eva status", () => {
  test("shows only with a token and no paired chat: an old file stays after a removal", () => {
    writeFileSync(paths.telegramPairingCode, "EVA-1A2B3C4D\n");
    expect(shownPairingCode(paths)).toBeNull();
    saveSecrets(paths, { telegramBotToken: "123:abc" });
    expect(shownPairingCode(paths)).toBe("EVA-1A2B3C4D");
    saveConfig(paths, {
      ...defaultConfig,
      telegram: { allowedChatId: 4242, allowedUserId: 4242, setupDismissed: false, classicMessages: false },
    });
    expect(shownPairingCode(paths)).toBeNull();
  });

  test("shows nothing when the file is missing or empty", () => {
    saveSecrets(paths, { telegramBotToken: "123:abc" });
    expect(shownPairingCode(paths)).toBeNull();
    writeFileSync(paths.telegramPairingCode, "\n");
    expect(shownPairingCode(paths)).toBeNull();
  });
});
