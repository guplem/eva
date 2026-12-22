import { afterEach, describe, expect } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { loadGitHubAccount } from "../../../../src/core/instance/commit-identity.ts";
import { defaultConfig, homePaths, loadSecrets, saveSecrets } from "../../../../src/core/settings/home.ts";
import { loadSettings } from "../../../../src/core/settings/settings.ts";
import { firstFreePort } from "../../../../src/frontends/cli/setup-port.ts";
import { type SetupQuestion } from "../../../../src/frontends/cli/setup-questions.ts";
import { EvaError, isEvaError } from "../../../../src/shared/errors.ts";
import { type ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { scriptedRunner } from "../../../support/fake-host.ts";
import { createGitSandbox } from "../../../support/git-sandbox.ts";
import { root, home, existingVault, setupTest, gitRunner, setup, useRunSetupHarness } from "./cli-support.ts";
import { okRunner } from "./setup-support.ts";

describe("runSetup", () => {
  useRunSetupHarness();

  describe("the harness install (#136)", () => {
    const archive = new TextEncoder().encode("a pretend pi archive");
    let server: ReturnType<typeof Bun.serve> | null = null;
    afterEach(() => {
      void server?.stop(true);
      server = null;
    });

    /** A fake pi release; `broken` serves no files. */
    function serveRelease(broken = false): string {
      const hash = createHash("sha256").update(archive).digest("hex");
      void server?.stop(true);
      server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(request) {
          const path = new URL(request.url).pathname;
          if (broken) return new Response("not found", { status: 404 });
          if (path === "/SHA256SUMS") return new Response(`${hash}  pi-linux-x64.tar.gz\n`);
          if (path === "/gh-latest")
            return Response.json({
              tag_name: "v2.62.0",
              assets: ["gh_2.62.0_checksums.txt", "gh_2.62.0_linux_amd64.tar.gz"].map((name) => ({
                name,
                browser_download_url: `http://127.0.0.1:${String(server?.port)}/${name}`,
              })),
            });
          if (path === "/gh_2.62.0_checksums.txt") return new Response(`${hash}  gh_2.62.0_linux_amd64.tar.gz\n`);
          return path === "/pi-linux-x64.tar.gz" || path === "/gh_2.62.0_linux_amd64.tar.gz"
            ? new Response(archive)
            : new Response("", { status: 404 });
        },
      });
      return `http://127.0.0.1:${String(server.port)}`;
    }

    /** No engine answers until its install ran; `failClaude` makes the Claude Code installer fail. */
    const installRunner = (commands: string[][], failClaude = false): ProcessRunner => {
      let claude = false;
      return {
        run: (command) => {
          commands.push([...command]);
          const program = command[0] ?? "";
          if (program === "bash") {
            if (failClaude) return Promise.resolve({ exitCode: 1, stdout: "", stderr: "the installer broke\n" });
            claude = true;
          } else if (program === "tar") {
            const target = command[command.indexOf("-C") + 1] ?? "";
            if (command.some((part) => part.includes("gh_"))) {
              mkdirSync(join(target, "bin"), { recursive: true });
              writeFileSync(join(target, "bin", "gh"), "pretend gh");
            } else writeFileSync(join(target, "pi"), "pretend program");
          } else if (command.at(-1) === "--version") {
            const found = program.endsWith("claude") ? claude && program === "claude" : existsSync(program);
            if (!found) return Promise.reject(new EvaError("process_failed", "Could not start it."));
          }
          return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
        },
      };
    };

    setupTest("with neither harness, setup installs both with no question, before the token question", async () => {
      const commands: string[][] = [];
      const lines: string[] = [];
      const asked: SetupQuestion[] = [];
      await setup({}, { runner: installRunner(commands), lines, asked, piReleasesBaseUrl: serveRelease() });
      expect(commands).toContainEqual(["bash", "-c", "curl -fsSL https://claude.ai/install.sh | bash"]);
      expect(commands.some((command) => command[0] === "tar")).toBe(true);
      expect(existsSync(join(home, ".local", "lib", "pi", "pi"))).toBe(true);
      expect(asked).not.toContain("engine");
      const text = lines.join("\n");
      expect(text).toContain("Installed Claude Code: claude.");
      // Setup runs as Linux here, so the path has forward slashes on every machine.
      expect(text).toContain(`Installed pi: ${posix.join(home, ".local", "lib", "pi", "pi")}.`);
      expect(text).toContain("and type /login");
      expect(text).toContain("run `claude setup-token`");
    });

    setupTest("with no uv, setup installs it after the harnesses, for the Google tools", async () => {
      const commands: string[][] = [];
      const lines: string[] = [];
      await setup({}, { runner: installRunner(commands), lines, piReleasesBaseUrl: serveRelease() });
      expect(commands).toContainEqual(["sh", "-c", "curl -LsSf https://astral.sh/uv/install.sh | sh"]);
      expect(lines.join("\n")).toContain("Installing uv");
    });

    setupTest("with no gh, setup installs it after uv, for the agents' pushes", async () => {
      const commands: string[][] = [];
      const lines: string[] = [];
      const base = serveRelease();
      await setup(
        {},
        { runner: installRunner(commands), lines, piReleasesBaseUrl: base, ghReleaseUrl: `${base}/gh-latest` },
      );
      expect(existsSync(join(home, ".local", "lib", "gh", "bin", "gh"))).toBe(true);
      const text = lines.join("\n");
      expect(text).toContain("Installing gh, for your agents' pushes.");
      expect(text).toContain(`Installed gh: ${posix.join(home, ".local", "lib", "gh", "bin", "gh")}.`);
    });

    setupTest("a gh too old for Eva's login gets a new one; a failed install lets setup go on", async () => {
      const lines: string[] = [];
      const installing = installRunner([]);
      const runner: ProcessRunner = {
        run: (command, runOptions) =>
          command[0] === "gh"
            ? Promise.resolve({ exitCode: 0, stdout: "gh version 2.4.0\n", stderr: "" })
            : installing.run(command, runOptions),
      };
      await setup({}, { runner, lines, piReleasesBaseUrl: serveRelease() });
      const text = lines.join("\n");
      expect(text).toContain("Installing a new gh: gh 2.4.0 is too old for Eva's GitHub login.");
      expect(text).toContain("Eva could not install gh");
      expect(text).toContain("Setup goes on without it.");
    });

    setupTest("a script can skip the installs; a person is never asked", async () => {
      const commands: string[][] = [];
      const asked: SetupQuestion[] = [];
      await setup({ installEngines: "no" }, { interactive: false, runner: installRunner(commands), asked });
      expect(commands.some((command) => ["bash", "tar", "sh"].includes(command[0] ?? ""))).toBe(false);
      asked.length = 0;
      await setup({}, { runner: scriptedRunner([]), asked });
      expect(asked).not.toContain("installEngines");
    });

    setupTest("a failed Claude Code install does not stop the pi install", async () => {
      const lines: string[] = [];
      await setup({}, { runner: installRunner([], true), lines, piReleasesBaseUrl: serveRelease() });
      const text = lines.join("\n");
      expect(text).toContain("bash failed: the installer broke. Run `curl");
      expect(text).toContain("Setup goes on without it.");
      expect(text).toContain("Installed pi:");
    });

    setupTest("each instance logs in to pi in its own folder", async () => {
      const lines: string[] = [];
      await setup(
        {},
        {
          runner: installRunner([]),
          lines,
          piReleasesBaseUrl: serveRelease(),
        },
      );
      expect(lines.join("\n")).toContain(`PI_CODING_AGENT_DIR='${join(home, "engines", "pi-agent")}' '`);
    });

    setupTest("only the missing harness installs", async () => {
      const commands: string[][] = [];
      const installing = installRunner(commands);
      const runner: ProcessRunner = {
        run: (command, runOptions) =>
          command[0] === "claude" ? okRunner.run(command, runOptions) : installing.run(command, runOptions),
      };
      await setup({}, { runner, piReleasesBaseUrl: serveRelease() });
      expect(commands.some((command) => command[0] === "bash")).toBe(false);
      expect(commands.some((command) => command[0] === "tar")).toBe(true);
    });

    setupTest("a script answers yes or no to the installs, and nothing else", async () => {
      let caught: unknown;
      try {
        await setup({ installEngines: "false" }, { interactive: false, runner: scriptedRunner([]) });
      } catch (error) {
        caught = error;
      }
      expect(isEvaError(caught, "config_invalid")).toBe(true);
    });

    setupTest("an installed harness stays as it is", async () => {
      const commands: string[][] = [];
      await setup({}, { runner: scriptedRunner(commands) });
      expect(commands.some((command) => command[0] === "bash" || command[0] === "tar")).toBe(false);
    });

    setupTest("a failed install gives the steps, and setup goes on, in a script too", async () => {
      for (const interactive of [true, false]) {
        const lines: string[] = [];
        await setup(
          { claudeToken: "a-claude-setup-token-value" },
          { interactive, runner: installRunner([], true), lines, piReleasesBaseUrl: serveRelease(true) },
        );
        const text = lines.join("\n");
        expect(text).toContain("the installer broke");
        expect(text).toContain("Run `curl -fsSL https://claude.ai/install.sh | bash`");
        expect(text).toContain("Run `curl -fsSL https://pi.dev/install.sh | sh`");
        expect(loadSecrets(homePaths(home)).claudeOauthToken).toBe("a-claude-setup-token-value");
        void server?.stop(true);
      }
    });
  });

  setupTest("a port that another program uses is not suggested", async () => {
    const taken = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    try {
      const port = taken.port ?? 0;
      expect(await firstFreePort(port)).toBeGreaterThan(port);
      expect(await firstFreePort(port + 1)).toBeGreaterThan(port);
    } finally {
      await taken.stop(true);
    }
  });

  setupTest("the port of another Eva on this computer is not suggested, even while she is stopped", async () => {
    mkdirSync(join(root, "eva-other"));
    writeFileSync(join(root, "eva-other", "config.json"), JSON.stringify({ port: defaultConfig.port }));
    await setup({});
    expect(loadSettings(homePaths(home)).config.port).toBeGreaterThan(defaultConfig.port);
    expect(await firstFreePort(defaultConfig.port, new Set([defaultConfig.port]))).toBeGreaterThan(defaultConfig.port);
  });

  setupTest("Eva clones the vault from its repository into her home, with the GitHub token", async () => {
    const remote = createGitSandbox();
    try {
      const commands: { command: string[]; token: string | undefined }[] = [];
      const recording: ProcessRunner = {
        run: (command, options) => {
          if (command[0] === "git")
            commands.push({ command: [...command], token: options.environment["EVA_GITHUB_TOKEN"] });
          return gitRunner.run(command, options);
        },
      };
      const lines: string[] = [];
      const asked: SetupQuestion[] = [];
      await setup(
        { githubToken: "token-for-the-test", vaultRepository: remote.remote },
        { runner: recording, lines, asked },
      );
      const config = loadSettings(homePaths(home)).config;
      expect(config.vaultPath).toBe(join(home, "vault"));
      expect(readFileSync(join(home, "vault", "AGENTS.md"), "utf8")).toContain("# Vault");
      expect(loadSecrets(homePaths(home)).githubToken).toBe("token-for-the-test");
      expect(commands[0]?.command).toContain("ls-remote");
      expect(commands[1]?.command).toContain("clone");
      expect(commands[1]?.token).toBe("token-for-the-test");
      expect(lines.join("\n")).toContain("Cloned the vault into");
      // With a repository, the folder has a default, so a person is not asked for it.
      expect(asked).not.toContain("vault");
      expect(loadGitHubAccount(homePaths(home))).toEqual({ id: 1234, login: "example-user", name: "Example User" });
      expect(lines.join("\n")).toContain(
        "Eva signs her commits as Example User <1234+example-user@users.noreply.github.com>.",
      );
    } finally {
      remote.dispose();
    }
  });

  setupTest("after a clone, setup names the missing vault places and offers to create them (#1183)", async () => {
    const remote = createGitSandbox();
    try {
      const lines: string[] = [];
      const asked: SetupQuestion[] = [];
      await setup(
        { githubToken: "token-for-the-test", vaultRepository: remote.remote, createVaultPlaces: "yes" },
        { runner: gitRunner, lines, asked },
      );
      const text = lines.join("\n");
      expect(text).toContain("Projects/");
      expect(text).toContain("Life/About me.md");
      // A vault that never had Eva reads as version 2: its upgrade brings the Life folders.
      expect(text).not.toContain("Life/Cases/");
      expect(text).toContain("essential");
      expect(text).toContain("Where your notes live");
      expect(asked).toContain("createVaultPlaces");
      expect(text).toContain("The vault has every place that Eva needs.");
      expect(existsSync(join(home, "vault", "Projects", "AGENTS.md"))).toBe(true);
    } finally {
      remote.dispose();
    }
  });

  setupTest("a no leaves the cloned vault as it is", async () => {
    const remote = createGitSandbox();
    try {
      const lines: string[] = [];
      await setup(
        { githubToken: "token-for-the-test", vaultRepository: remote.remote, createVaultPlaces: "no" },
        { runner: gitRunner, lines },
      );
      expect(existsSync(join(home, "vault", "Projects"))).toBe(false);
      expect(lines.join("\n")).toContain("Eva warns until they exist");
    } finally {
      remote.dispose();
    }
  });

  setupTest("an empty answer creates the places, with the account's name in About me", async () => {
    const remote = createGitSandbox();
    try {
      await setup(
        { githubToken: "token-for-the-test", vaultRepository: remote.remote, createVaultPlaces: "" },
        { runner: gitRunner, lines: [] },
      );
      expect(existsSync(join(home, "vault", "Projects", "AGENTS.md"))).toBe(true);
      expect(readFileSync(join(home, "vault", "Life", "About me.md"), "utf-8")).toContain("Example User");
    } finally {
      remote.dispose();
    }
  });

  setupTest("the create answer is yes or no, and nothing else", async () => {
    const remote = createGitSandbox();
    let caught: unknown;
    try {
      await setup(
        { githubToken: "token-for-the-test", vaultRepository: remote.remote, createVaultPlaces: "maybe" },
        { runner: gitRunner, lines: [] },
      );
    } catch (error) {
      caught = error;
    } finally {
      remote.dispose();
    }
    expect(isEvaError(caught, "config_invalid")).toBe(true);
    expect(existsSync(join(home, "vault", "Projects"))).toBe(false);
  });

  setupTest(
    "a setup that keeps a saved token reads its account, so an older install gets its commit identity",
    async () => {
      saveSecrets(homePaths(home), { githubToken: "token-for-the-test" });
      await setup({ vault: existingVault }, { interactive: false });
      expect(loadGitHubAccount(homePaths(home))?.login).toBe("example-user");
    },
  );

  setupTest("a repository that git cannot read is asked again, with git's reason, and nothing is lost", async () => {
    const remote = createGitSandbox();
    try {
      const lines: string[] = [];
      const missing = join(home, "no-such-repository");
      await setup(
        {
          githubToken: ["token-for-the-test", ""],
          vaultRepository: [missing, remote.remote],
          timeZone: "Europe/Madrid",
        },
        { runner: gitRunner, lines },
      );
      expect(lines.join("\n")).toContain(`git could not read ${missing}`);
      expect(readFileSync(join(home, "vault", "AGENTS.md"), "utf8")).toContain("# Vault");
      expect(loadSecrets(homePaths(home)).githubToken).toBe("token-for-the-test");
    } finally {
      remote.dispose();
    }
  });

  setupTest("without a person to ask, a repository that git cannot read stops setup", async () => {
    const missing = join(home, "no-such-repository");
    let caught: unknown;
    try {
      await setup({ vaultRepository: missing }, { interactive: false, runner: gitRunner });
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "config_invalid")).toBe(true);
    expect(String(caught)).toContain(`git could not read ${missing}`);
  });
});
