import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  defaultConfig,
  instanceHome,
  loadSecrets,
  saveConfig,
  saveSecrets,
} from "../../../../src/core/settings/home.ts";
import { loadSettings } from "../../../../src/core/settings/settings.ts";
import { describeFailure, runCli, type CliWiring } from "../../../../src/frontends/cli/commands.ts";
import { EvaError } from "../../../../src/shared/errors.ts";
import { exitCodes } from "../../../../src/shared/exit-codes.ts";
import { fakeHost, scriptedRunner } from "../../../support/fake-host.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import { noWiring, run, inRoot, printed, root, paths, useCommandsHome } from "./commands-support.ts";

useCommandsHome();

describe("runCli without a home", () => {
  test("help, version and a usage error need no home", async () => {
    const host = fakeHost();
    expect(await runCli(["help"], host, noWiring)).toBe(exitCodes.clean);
    expect(printed(host)).toContain("Usage: eva");
    expect(await runCli(["version"], host, noWiring)).toBe(exitCodes.clean);
    expect(await runCli(["fly"], host, noWiring)).toBe(exitCodes.badConfig);
    expect(host.errors.join("")).toContain("Unknown command fly.");
  });

  test("run starts the whole Eva through the wiring, in the home of the only Eva", async () => {
    const served: string[] = [];
    const wiring: CliWiring = {
      ...noWiring,
      serve: (served_paths) => {
        served.push(served_paths.root);
        return Promise.resolve(exitCodes.update);
      },
    };
    expect(await runCli([], inRoot(fakeHost()), wiring)).toBe(exitCodes.update);
    expect(served).toEqual([paths.root]);
  });
});

describe("eva, when this Eva already runs (#321)", () => {
  const lockedWiring: CliWiring = {
    ...noWiring,
    serve: () =>
      Promise.reject(new EvaError("instance_locked", "Another Eva (pid 5) already runs with this home folder.")),
  };

  async function refusalOf(argv: string[]): Promise<string> {
    try {
      await runCli(argv, inRoot(fakeHost()), lockedWiring);
    } catch (error) {
      if (error instanceof EvaError && error.code === "instance_locked") return error.message;
      throw error;
    }
    throw new Error("no refusal");
  }

  test("says that she runs, and names the commands that show her state", async () => {
    const text = await refusalOf(["--instance", "test"]);
    expect(text).toContain("This Eva (test) already runs");
    expect(text).toContain("`eva status`");
    expect(text).toContain("`eva link`");
    expect(text).toContain("`eva help`");
    expect(text).not.toContain("pid");
  });

  test("with several Evas, the commands name her", async () => {
    mkdirSync(instanceHome(root, "ana"));
    writeFileSync(join(instanceHome(root, "ana"), "config.json"), "{}\n");
    expect(await refusalOf(["--instance", "test"])).toContain("`eva --instance test status`");
  });
});

describe("describeFailure", () => {
  test("maps each error to its exit code; only an unexpected error shows a stack, redacted", () => {
    expect(describeFailure(new EvaError("config_invalid", "Bad config."))).toEqual({
      exitCode: exitCodes.badConfig,
      text: "Bad config.\n",
    });
    expect(describeFailure(new EvaError("instance_locked", "Another Eva runs."))).toEqual({
      exitCode: exitCodes.secondInstance,
      text: "Another Eva runs.\n",
    });
    expect(describeFailure(new EvaError("update_failed", "No update."))).toEqual({
      exitCode: exitCodes.crash,
      text: "No update.\n",
    });
    const crash = describeFailure(new Error("token ghp_abcdefghijklmnopqrstuvwxyz0123456789 leaked"));
    expect(crash.exitCode).toBe(exitCodes.crash);
    expect(crash.text).toStartWith("Eva stopped on an error: Error: token");
    expect(crash.text).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(describeFailure("plain").text).toBe("Eva stopped on an error: plain\n");
  });
});

describe("doctor and setup", () => {
  test("doctor passes when each tool answers", async () => {
    const host = fakeHost();
    expect(await run(host, "doctor")).toBe(exitCodes.clean);
    expect(host.commands.some((command) => command[0] === "git")).toBe(true);
  });

  test("doctor shows the Google state, offline when a part is missing", async () => {
    const host = fakeHost();
    expect(await run(host, "doctor")).toBe(exitCodes.clean);
    expect(printed(host)).toContain("off     Google: not set up.");
    saveSecrets(paths, {
      googleOauthClientId: "123456789012-clientid.apps.googleusercontent.com",
      googleOauthClientSecret: "GOCSPX-client-secret-value",
    });
    const withClient = fakeHost();
    expect(await run(withClient, "doctor")).toBe(exitCodes.clean);
    expect(printed(withClient)).toContain("failed  Google: No Google account is logged in.");
  });

  test("doctor fails when a required tool is missing", async () => {
    const host = fakeHost({ runner: scriptedRunner([], () => ({ exitCode: 1 })) });
    expect(await run(host, "doctor")).toBe(exitCodes.crash);
  });

  test("a non-interactive setup reads its answers from EVA_* variables", async () => {
    const host = fakeHost({ environment: { ...gitEnvironment, EVA_PORT: "7421" } });
    expect(await run(host, "setup", "--non-interactive")).toBe(exitCodes.clean);
    expect(loadSettings(paths).config.port).toBe(7421);
    expect(loadSecrets(paths).localApiToken).toBeString();
  });

  test("setup of a second Eva asks which Tailscale account uses her, and saves it (#322)", async () => {
    mkdirSync(instanceHome(root, "ana"));
    writeFileSync(join(instanceHome(root, "ana"), "config.json"), "{}\n");
    // This setup makes the Eva: she has no config yet.
    rmSync(paths.config);
    const status = JSON.stringify({
      BackendState: "Running",
      Self: { DNSName: "server.example-tailnet.ts.net.", UserID: 1 },
      User: { "1": { LoginName: "owner@example.com" }, "2": { LoginName: "partner@example.com" } },
    });
    const commands: string[][] = [];
    const host = fakeHost({
      userHome: join(root, "user"),
      runner: scriptedRunner(commands, (command) =>
        command.includes("status") && command.includes("--json") ? { stdout: status } : undefined,
      ),
      withPrompt: (work) =>
        work((question) =>
          Promise.resolve(
            question.includes("GitHub login") ? "skip" : question.includes("number or an account") ? "2" : "",
          ),
        ),
    });
    expect(await run(host, "setup")).toBe(exitCodes.clean);
    expect(printed(host)).toContain("2. partner@example.com");
    expect(loadSettings(paths).config.remoteAccess.allowedTailscaleIdentities).toEqual(["partner@example.com"]);

    // The owner's own Eva, set up again beside the new one, keeps her account with no question.
    const owner = fakeHost({
      userHome: join(root, "user"),
      runner: scriptedRunner([], (command) =>
        command.includes("status") && command.includes("--json") ? { stdout: status } : undefined,
      ),
      withPrompt: (work) => work((question) => Promise.resolve(question.includes("GitHub login") ? "skip" : "")),
    });
    await runCli(["--instance", "ana", "setup"], inRoot(owner), noWiring);
    expect(printed(owner)).not.toContain("Which account uses this Eva?");
  });

  test("an interactive setup asks at the console, and starts Eva as a service", async () => {
    // Enter at the GitHub question would start a real browser login, so this person skips it.
    const host = fakeHost({
      userHome: join(root, "user"),
      withPrompt: (work) => work((question) => Promise.resolve(question.includes("GitHub login") ? "skip" : "")),
    });
    expect(await run(host, "setup")).toBe(exitCodes.clean);
    expect(loadSecrets(paths).localApiToken).toBeString();
    expect(host.commands).toContainEqual(["systemctl", "--user", "enable", "--now", "eva-test.service"]);
    // The fake runs no real Eva, so she never answers, and setup goes on.
    expect(printed(host)).toContain("Eva did not start.");
  });

  test("Ctrl+C at a setup question prints one line on how to go on, with no stack (#407)", async () => {
    const host = fakeHost({
      userHome: join(root, "user"),
      withPrompt: (work) =>
        work((question) =>
          question.includes("GitHub login")
            ? Promise.resolve("skip")
            : Promise.reject(new EvaError("prompt_stopped", "Stopped with Ctrl+C.")),
        ),
    });
    expect(await run(host, "setup")).toBe(exitCodes.clean);
    expect(printed(host)).toContain("Setup stopped. Each answer is saved. Run `eva setup` to go on.");
    expect(printed(host) + host.errors.join("")).not.toContain("    at ");
    // Another command that asks, such as the instance choice, says only that it stopped.
    saveSecrets(paths, { localApiToken: "test-token" });
    const other = fakeHost({
      withPrompt: () => Promise.reject(new EvaError("prompt_stopped", "Stopped with Ctrl+C.")),
    });
    expect(await run(other, "chat")).toBe(exitCodes.clean);
    expect(printed(other)).toContain("Stopped.");
  });

  test("setup explains Enter before the first question, and asks the name in its own step", async () => {
    const log: string[] = [];
    // A config folder with no Eva yet, so setup asks the name.
    const empty = join(root, "no-eva");
    const host = fakeHost({
      environment: { ...gitEnvironment, XDG_CONFIG_HOME: empty, APPDATA: empty },
      userHome: join(root, "user"),
      write: (text) => log.push(text),
      withPrompt: (work) =>
        work((question) => {
          log.push(question);
          return Promise.resolve(question.includes("GitHub login") ? "skip" : "");
        }),
    });
    expect(await runCli(["setup"], host, noWiring)).toBe(exitCodes.clean);
    const text = log.join("");
    const at = (part: string): number => text.indexOf(part);
    expect(at("Press Enter to keep")).toBeGreaterThan(-1);
    expect(at("Press Enter to keep")).toBeLessThan(at("Step 1 of 9: Name"));
    expect(at("Step 1 of 9: Name")).toBeLessThan(at("> Name of this Eva [example]: "));
    expect(at("> Name of this Eva [example]: ")).toBeLessThan(at(join(empty, "eva-example")));
    expect(at(join(empty, "eva-example"))).toBeLessThan(at("Step 2 of 9: Programs"));
  });
});

describe("the client commands", () => {
  test("devices allow needs a running Eva, which holds the waiting devices", async () => {
    const host = fakeHost();
    expect(await run(host, "devices", "allow", "AB2C")).toBe(exitCodes.badConfig);
    expect(host.errors.join("")).toContain("Eva does not run");
  });

  test("open needs a running Eva, and says how to start her", async () => {
    const host = fakeHost();
    expect(await run(host, "open")).toBe(exitCodes.badConfig);
    expect(host.errors.join("")).toContain("`eva service install`");
  });

  test("need the local token from setup", async () => {
    const host = fakeHost();
    expect(await run(host, "status")).toBe(exitCodes.badConfig);
    expect(host.errors.join("")).toContain("Run `eva setup` first.");
  });

  test("say that Eva may not run when the API does not answer", async () => {
    saveSecrets(paths, { localApiToken: "token" });
    saveConfig(paths, { ...defaultConfig, port: 1025 });
    const host = fakeHost();
    expect(await run(host, "projects")).toBe(exitCodes.crash);
    expect(host.errors.join("")).toContain("Is Eva running?");
  });

  test("status says plainly that Eva does not run", async () => {
    saveSecrets(paths, { localApiToken: "token" });
    saveConfig(paths, { ...defaultConfig, port: 1025 });
    const host = fakeHost();
    expect(await run(host, "status")).toBe(exitCodes.crash);
    expect(printed(host)).toBe(
      "Eva is not running. Start her with `eva service install`, or run `eva` in another terminal.\n",
    );
  });
});
