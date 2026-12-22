import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import type { EvaOptions } from "../../../../src/core/eva-options.ts";
import { defaultConfig, homePaths, loadSecrets } from "../../../../src/core/settings/home.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import type { ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { ghInstallRunner, serveGhRelease } from "../../../support/fake-gh-release.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import { sandbox, vault, home, eva, engine, useEvaWithExampleProject } from "../../../support/eva-example-project.ts";

useEvaWithExampleProject();

describe("the Claude Code login from the page", () => {
  const address = "https://claude.com/cai/oauth/authorize?code=true&state=example-state";
  const token = `sk-ant-oat01-${"x".repeat(80)}`;

  test("runs claude setup-token in this Eva's Claude folder, and saves the token", async () => {
    const started: { command: readonly string[]; environment: Readonly<Record<string, string>> }[] = [];
    const withClaude = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: { claudeOauthToken: "sk-ant-oat01-old-token-value" },
      engines: [engine],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      claudeExecutable: "/opt/example/claude",
      startTerminal: (command, options) => {
        started.push({ command, environment: options.environment });
        let output = `${address}\r\nPaste code here if prompted >`;
        const listeners: (() => void)[] = [];
        return {
          output: () => output,
          received: () => output.length,
          onOutput: (listener) => {
            listeners.push(listener);
            return () => undefined;
          },
          write: () => {
            output += `\r\n${token}\r\n`;
            for (const listener of listeners) listener();
          },
          exited: new Promise<number>(() => undefined),
          stop: () => undefined,
        };
      },
    });
    try {
      expect(await withClaude.engineLogins.startClaude()).toEqual({ url: address });
      expect(started[0]?.command).toEqual(["/opt/example/claude", "setup-token"]);
      expect(started[0]?.environment["CLAUDE_CONFIG_DIR"]).toBe(join(home, "engines", "claude"));
      // The old token must not log claude in: the new login may be another account.
      expect(started[0]?.environment["CLAUDE_CODE_OAUTH_TOKEN"]).toBeUndefined();
      expect(await withClaude.engineLogins.finishClaude("example-code#example-state")).toEqual({ restartNeeded: true });
      expect(loadSecrets(homePaths(home)).claudeOauthToken).toBe(token);
    } finally {
      withClaude.stop();
    }
  });

  test("says so when this machine has no claude program", async () => {
    const error = await eva.engineLogins.startClaude().catch((caught: unknown) => caught);
    expect(String(error)).toContain("did not find the claude program");
  });
});

describe("program installs from the page (#242)", () => {
  /** Each installer marks its program as there; `--version` answers only after that. */
  const installRunner = (): ProcessRunner & { readonly installed: Set<string> } => {
    const installed = new Set<string>();
    const base = fakeGh(systemProcessRunner);
    const answer = (ok: boolean): Promise<{ exitCode: number; stdout: string; stderr: string }> =>
      Promise.resolve(ok ? { exitCode: 0, stdout: "1.0.0\n", stderr: "" } : { exitCode: 1, stdout: "", stderr: "" });
    return {
      installed,
      run: (command, options) => {
        const line = command.join(" ");
        if (line.includes("claude.ai/install.sh")) installed.add("claude");
        else if (line.includes("astral.sh/uv/install.sh")) installed.add("uv");
        else if (command[1] === "--version") {
          const program = (command[0] ?? "").split("/").at(-1) ?? "";
          // As for a PATH without the installer folder: claude answers only by its full path. uvx answers by name.
          return answer(installed.has(program === "uvx" ? "uv" : program) && command[0] !== "claude");
        } else return base.run(command, options);
        return answer(true);
      },
    };
  };
  const make = (runner: ProcessRunner, overrides: Partial<EvaOptions> = {}): Eva =>
    new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [],
      runner,
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      toolPlaces: { platform: "linux", userHome: home, standalone: false },
      toolInstall: { arch: "x64" },
      ...overrides,
    });

  test("with no engine program, the page installs Claude Code, and the step moves on to the login", async () => {
    const runner = installRunner();
    const started: (readonly string[])[] = [];
    const instance = make(runner, {
      startTerminal: (command) => {
        started.push(command);
        throw new Error("No terminal in a test.");
      },
    });
    const engineStep = async (): Promise<string> =>
      (await instance.setup.state()).progress.find((step) => step.key === "engine")?.detail ?? "";
    try {
      expect((await instance.setup.state()).engines).toEqual([]);
      expect((await instance.setup.state()).restartNeeded).toBe(false);
      expect(await engineStep()).toContain("Install Claude Code");
      expect(await engineStep()).not.toContain("eva setup");
      const before = await instance.engineLogins.startClaude().catch((caught: unknown) => String(caught));
      expect(before).toContain("Install Claude Code");
      expect(before).not.toContain("eva setup");
      expect((await instance.tools.install("claude")).ok).toBe(true);
      const after = await instance.setup.state();
      // A new chat offers only the engines that run, so the new program waits for the restart.
      expect(after.engines).toEqual([]);
      expect(after.installedEngines).toEqual(["claude-code"]);
      // The engines start with Eva, so a chat needs a restart.
      expect(after.restartNeeded).toBe(true);
      expect(await engineStep()).toContain("Start the login");
      await instance.engineLogins.startClaude().catch(() => undefined);
      // The tool places say Linux, so the program path uses Linux separators, also on Windows.
      expect(started[0]).toEqual([posix.join(home, ".local", "bin", "claude"), "setup-token"]);
      expect(instance.status().chatBlocker).toBe("engine");
      await instance.settings.saveSecret("claudeOauthToken", "sk-ant-oat-a-token-value");
      expect(instance.status().chatBlocker).toBe("restart");
    } finally {
      instance.stop();
    }
  });

  test("with a Google account and no uv, the setup state offers the uv install", async () => {
    const runner = installRunner();
    const signedOut = make(runner);
    try {
      expect((await signedOut.setup.state()).uvMissing).toBe(false);
    } finally {
      signedOut.stop();
    }
    const instance = make(runner, {
      config: {
        ...defaultConfig,
        vaultPath: vault,
        timeZone: "UTC",
        google: { ...defaultConfig.google, email: "person@example.com" },
      },
    });
    try {
      expect((await instance.setup.state()).uvMissing).toBe(true);
      expect(await instance.tools.install("uv")).toMatchObject({ ok: true });
      const after = await instance.setup.state();
      expect(after.uvMissing).toBe(false);
    } finally {
      instance.stop();
    }
  });

  test("a failed install says what went wrong, and adds no engine", async () => {
    const instance = make({
      run: (command, options) =>
        command.join(" ").includes("claude.ai/install.sh")
          ? Promise.resolve({ exitCode: 1, stdout: "", stderr: "curl: could not resolve host" })
          : systemProcessRunner.run(command, options),
    });
    try {
      const result = await instance.tools.install("claude");
      expect(result.ok).toBe(false);
      expect(result.message).toContain("could not resolve host");
      expect((await instance.setup.state()).engines).toEqual([]);
    } finally {
      instance.stop();
    }
  });
});

describe("the GitHub login from the page", () => {
  test("shows the code, then saves the token as a pasted one, with the account", async () => {
    const github = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) =>
        request.headers.get("authorization") === "Bearer gho_page_login"
          ? Response.json({ login: "example-user", name: "Example User", id: 7 })
          : Response.json({ message: "Bad credentials" }, { status: 401 }),
    });
    const gh = fakeGh(systemProcessRunner);
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [engine],
      runner: gh,
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      githubApiBaseUrl: `http://127.0.0.1:${String(github.port)}`,
      githubBrowserLogin: (show) => {
        show("ABCD-1234", "https://github.com/login/device");
        return Promise.resolve("gho_page_login");
      },
    });
    const githubStep = async (): Promise<string | undefined> =>
      (await instance.setup.state()).progress.find((step) => step.key === "github")?.state;
    try {
      expect(await instance.github.startLogin()).toEqual({ code: "ABCD-1234", url: "https://github.com/login/device" });
      expect(await instance.github.finishLogin()).toEqual({ restartNeeded: true });
      expect(loadSecrets(homePaths(home)).githubToken).toBe("gho_page_login");
      // One login: the agents' gh gets the same token, on stdin (#244). The version read comes first.
      expect(gh.calls.map((call) => call.command.slice(0, 3))).toEqual([
        ["gh", "--version"],
        ["gh", "auth", "login"],
      ]);
      expect(gh.calls[1]?.stdin).toBe("gho_page_login\n");
      expect(await githubStep()).toBe("done");
      // Removing the token logs the agents out too, with no gh process: gh's logout reaches the keyring.
      await instance.settings.saveSecret("githubToken", null);
      expect(gh.calls).toHaveLength(2);
      expect(readFileSync(join(home, "engines", "gh", "hosts.yml"), "utf8")).not.toContain("github.com");
      expect(await githubStep()).toBe("optional");
    } finally {
      instance.stop();
      await github.stop(true);
    }
  });

  // A phone cannot install gh: Log in must fix a missing or old gh on its own.
  test("a machine with no gh, or an old one, gets the latest gh before the login", async () => {
    const github = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => Response.json({ login: "example-user", id: 7 }),
    });
    const release = serveGhRelease();
    try {
      for (const version of [null, "2.4.0"]) {
        const gh = fakeGh(systemProcessRunner);
        const runner = ghInstallRunner(gh, { version });
        const instance = new Eva({
          paths: homePaths(home),
          config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
          secrets: {},
          engines: [engine],
          runner,
          processEnvironment: gitEnvironment,
          now: () => new Date(),
          basePrompt: "Base.",
          githubApiBaseUrl: `http://127.0.0.1:${String(github.port)}`,
          toolPlaces: { platform: "linux", userHome: home, standalone: false },
          toolInstall: { arch: "x64", ghReleaseUrl: release.url },
        });
        try {
          await instance.settings.saveSecret("githubToken", "gho_fresh_machine");
          expect(runner.installs).toBe(1);
          expect(gh.calls.map((call) => call.command.slice(0, 3))).toContainEqual(["gh", "auth", "login"]);
          expect(await instance.checks.run("github")).toMatchObject({ ok: true });
        } finally {
          instance.stop();
        }
      }
    } finally {
      await release.stop();
      await github.stop(true);
    }
  });

  test("a failed gh install skips the login, and the log says why", async () => {
    const github = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => Response.json({ login: "example-user", id: 7 }),
    });
    const gh = fakeGh(systemProcessRunner);
    const warnings: string[] = [];
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [engine],
      runner: ghInstallRunner(gh, { version: null }),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      githubApiBaseUrl: `http://127.0.0.1:${String(github.port)}`,
      toolPlaces: { platform: "linux", userHome: home, standalone: false },
      toolInstall: { arch: "x64", ghReleaseUrl: "http://127.0.0.1:1/latest" },
      logger: {
        log: (level, message) => {
          if (level === "warn") warnings.push(message);
        },
      },
    });
    try {
      await instance.settings.saveSecret("githubToken", "gho_offline_machine");
      expect(gh.calls.filter((call) => call.command[1] === "auth")).toEqual([]);
      expect(warnings.join("\n")).toContain("Eva could not install gh");
    } finally {
      instance.stop();
      await github.stop(true);
    }
  });

  test("a removal during a slow save leaves the agents' gh logged out", async () => {
    // GitHub answers the account read late, so the save's gh login would come after the removal.
    const github = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async () => {
        await Bun.sleep(300);
        return Response.json({ login: "example-user", id: 7 });
      },
    });
    const gh = fakeGh(systemProcessRunner);
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [engine],
      runner: gh,
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      githubApiBaseUrl: `http://127.0.0.1:${String(github.port)}`,
    });
    try {
      await Promise.all([
        instance.settings.saveSecret("githubToken", "gho_slow"),
        instance.settings.saveSecret("githubToken", null),
      ]);
      expect(loadSecrets(homePaths(home)).githubToken).toBeUndefined();
      expect(gh.calls.filter((call) => call.command[2] === "login")).toEqual([]);
      expect((await instance.setup.state()).progress.find((step) => step.key === "github")?.state).toBe("optional");
    } finally {
      instance.stop();
      await github.stop(true);
    }
  });

  test("a token that gh refuses is still saved, and the step says what to do", async () => {
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [engine],
      runner: fakeGh(systemProcessRunner, "error validating token: missing required scope 'read:org'"),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      // Nothing listens here: the account read fails at once, and the save goes on.
      githubApiBaseUrl: "http://127.0.0.1:9",
    });
    try {
      expect(await instance.settings.saveSecret("githubToken", "gho_old_scopes")).toEqual({
        saved: true,
        restartNeeded: true,
      });
      expect(loadSecrets(homePaths(home)).githubToken).toBe("gho_old_scopes");
      const github = (await instance.setup.state()).progress.find((step) => step.key === "github");
      expect(github?.state).toBe("missing");
      expect(github?.detail).toContain("Log in with GitHub");
    } finally {
      instance.stop();
    }
  });

  test("with no OAuth App, the error says to paste a token", async () => {
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: {},
      engines: [engine],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      githubBrowserLogin: null,
    });
    try {
      const error = await instance.github.startLogin().catch((caught: unknown) => caught);
      expect(String(error)).toContain("Paste a token");
    } finally {
      instance.stop();
    }
  });
});

describe("the vault step on the page", () => {
  const withoutVault = (githubApiBaseUrl?: string): Eva =>
    new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, timeZone: "UTC" },
      secrets: {},
      engines: [engine],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      ...(githubApiBaseUrl === undefined ? {} : { githubApiBaseUrl }),
    });
  const vaultStep = async (instance: Eva): Promise<string | undefined> =>
    (await instance.setup.state()).progress.find((step) => step.key === "vault")?.state;

  test("a token saved on the page lists the repositories, and a clone shows the step as done", async () => {
    const github = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) =>
        request.headers.get("authorization") === "Bearer a-page-token"
          ? Response.json([{ full_name: "you/vault", clone_url: sandbox.remote, private: true }])
          : Response.json({ message: "Bad credentials" }, { status: 401 }),
    });
    const instance = withoutVault(`http://127.0.0.1:${String(github.port)}`);
    try {
      expect(await vaultStep(instance)).toBe("missing");
      await instance.settings.saveSecret("githubToken", "a-page-token");
      const [repository] = await instance.setup.repositories();
      expect(repository?.fullName).toBe("you/vault");
      const result = await instance.setup.cloneVault(repository?.cloneUrl ?? "");
      expect(result.folder).toBe(join(home, "vault"));
      // The page names the places that the cloned vault lacks (#1183).
      expect(result.missingPlaces?.map((place) => place.path)).toContain("Projects/");
      expect(existsSync(join(home, "vault", "AGENTS.md"))).toBe(true);
      const state = await instance.setup.state();
      expect(state.progress.find((step) => step.key === "vault")?.state).toBe("done");
      // The running Eva keeps the vault of her start.
      expect(state.restartNeeded).toBe(true);
      expect(state.vaultNeedsPush).toBe(false);
    } finally {
      instance.stop();
      await github.stop(true);
    }
  });

  test("a failed push of a new vault never sends a token back to the page", async () => {
    const instance = withoutVault();
    try {
      const token = "ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      const result = await instance.setup.createVault({
        name: "Sam",
        language: "English",
        notesLanguage: "",
        topics: [],
        password: "a long vault password",
        repository: `https://x-access-token:${token}@127.0.0.1:1/you/vault.git`,
      });
      expect(result.repository).toBeNull();
      expect(result.problem).toContain("could not push");
      expect(JSON.stringify(result)).not.toContain(token);
      // A password of another service has no known shape, so the login part of the address goes.
      // A failed push of the local vault throws, and its error goes to the page too.
      const refused = await instance.setup
        .pushVault("https://person:plain-password@127.0.0.1:1/you/vault.git")
        .catch((error: unknown) => error);
      expect(isEvaError(refused, "github_failed")).toBe(true);
      expect(String(refused)).not.toContain("plain-password");
    } finally {
      instance.stop();
    }
  });

  test("an empty saved folder shows the step as missing, and a new local vault asks for its push", async () => {
    const instance = withoutVault();
    try {
      mkdirSync(join(home, "notes"));
      writeFileSync(homePaths(home).config, JSON.stringify({ vaultPath: join(home, "notes") }));
      expect(await vaultStep(instance)).toBe("missing");
      const result = await instance.setup.createVault({
        name: "Sam",
        language: "English",
        notesLanguage: "Spanish",
        topics: [],
        password: "a long vault password",
        repository: "",
      });
      expect(result).toMatchObject({ folder: join(home, "notes"), repository: null });
      expect(readFileSync(join(home, "notes", "AGENTS.md"), "utf8")).toContain("**Write all notes in Spanish,**");
      expect(await vaultStep(instance)).toBe("done");
      expect((await instance.setup.state()).vaultNeedsPush).toBe(true);
      const bare = join(sandbox.root, "empty.git");
      mkdirSync(bare);
      sandbox.git(bare, "init", "-q", "--bare");
      expect((await instance.setup.pushVault(bare)).repository).toBe(bare);
      expect((await instance.setup.state()).vaultNeedsPush).toBe(false);
    } finally {
      instance.stop();
    }
  });
});
