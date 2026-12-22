import { describe, expect } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homePaths, loadSecrets, saveSecrets } from "../../../../src/core/settings/home.ts";
import { loadSettings } from "../../../../src/core/settings/settings.ts";
import { type SetupOptions, type SetupQuestion } from "../../../../src/frontends/cli/setup-questions.ts";
import { EvaError, isEvaError } from "../../../../src/shared/errors.ts";
import { type ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { createGitSandbox } from "../../../support/git-sandbox.ts";
import { home, existingVault, setupTest, githubApi, gitRunner, setup, useRunSetupHarness } from "./cli-support.ts";
import { okRunner } from "./setup-support.ts";

describe("runSetup", () => {
  useRunSetupHarness();

  describe("the GitHub login", () => {
    const githubVault = "https://github.com/example/vault";
    const tokenRunner = (tokens: (string | undefined)[]): ProcessRunner => ({
      run: (command, options) => {
        if (command[0] === "git") tokens.push(options.environment["EVA_GITHUB_TOKEN"]);
        return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
      },
    });
    const browserLogin = (logins: string[]): NonNullable<SetupOptions["githubLogin"]> => {
      return (show) => {
        show("ABCD-1234", "https://github.com/login/device");
        logins.push("login");
        return Promise.resolve(`gho_browser_token_${String(logins.length)}`);
      };
    };

    setupTest(
      "Enter logs in with the browser: setup says the access, shows the code, and saves the token",
      async () => {
        const lines: string[] = [];
        const logins: string[] = [];
        const tokens: (string | undefined)[] = [];
        await setup(
          { vaultRepository: githubVault },
          { lines, runner: tokenRunner(tokens), githubLogin: browserLogin(logins) },
        );
        const text = lines.join("\n");
        expect(text).toContain("read and write all your GitHub repositories");
        expect(text).toContain(
          ">> Your turn: open https://github.com/login/device on any device, and enter the code ABCD-1234.",
        );
        expect(text).toContain("Setup goes on by itself when you are done.");
        expect(logins).toEqual(["login"]);
        expect(loadSecrets(homePaths(home)).githubToken).toBe("gho_browser_token_1");
        expect(tokens.every((token) => token === "gho_browser_token_1")).toBe(true);
      },
    );

    setupTest("the login also logs in the agents' gh, and setup says so (#244)", async () => {
      const lines: string[] = [];
      const gh = fakeGh(okRunner);
      await setup({ vaultRepository: githubVault }, { lines, runner: gh, githubLogin: browserLogin([]) });
      expect(gh.calls.map((call) => call.command.slice(0, 3))).toContainEqual(["gh", "auth", "login"]);
      expect(gh.calls.find((call) => call.command[2] === "login")?.stdin).toBe("gho_browser_token_1\n");
      expect(lines.join("\n")).toContain("Your agents use the same GitHub login.");
    });

    setupTest("a token that gh refuses stays saved, and setup says how to fix the agents' login", async () => {
      const lines: string[] = [];
      const gh = fakeGh(okRunner, "error validating token: missing required scope 'read:org'");
      await setup(
        { githubToken: "ghp_without-scopes", vaultRepository: githubVault },
        { lines, runner: gh, githubLogin: browserLogin([]) },
      );
      expect(loadSecrets(homePaths(home)).githubToken).toBe("ghp_without-scopes");
      const text = lines.join("\n");
      expect(text).toContain("missing required scope 'read:org'");
      expect(text).toContain("Press Log in with GitHub on Eva's page");
      expect(text).not.toContain("Your agents use the same GitHub login.");
    });

    setupTest("a rerun with the same token leaves the agents' gh alone", async () => {
      saveSecrets(homePaths(home), { githubToken: "gho_saved" });
      const gh = fakeGh(okRunner);
      const lines: string[] = [];
      await setup({ vaultRepository: githubVault }, { lines, runner: gh, githubLogin: browserLogin([]) });
      // A hand-made gh login stays, and an old token with too few scopes waits for a new login on the page.
      expect(gh.calls.filter((call) => call.command[2] === "login")).toEqual([]);
      expect(lines.join("\n")).not.toContain("Your agents use the same GitHub login.");
    });

    setupTest("with a saved token, Enter keeps it, and login logs in again", async () => {
      const logins: string[] = [];
      await setup(
        { githubToken: "a-pasted-token", vaultRepository: githubVault },
        { githubLogin: browserLogin(logins) },
      );
      expect(logins).toEqual([]);
      expect(loadSecrets(homePaths(home)).githubToken).toBe("a-pasted-token");
      rmSync(join(home, "vault"), { recursive: true, force: true });
      await setup({ vaultRepository: githubVault }, { githubLogin: browserLogin(logins) });
      expect(logins).toEqual([]);
      expect(loadSecrets(homePaths(home)).githubToken).toBe("a-pasted-token");
      rmSync(join(home, "vault"), { recursive: true, force: true });
      await setup({ githubToken: "Login", vaultRepository: githubVault }, { githubLogin: browserLogin(logins) });
      expect(logins).toEqual(["login"]);
      expect(loadSecrets(homePaths(home)).githubToken).toBe("gho_browser_token_1");
    });

    setupTest("skip skips the login, and a failed login offers a pasted token instead", async () => {
      const logins: string[] = [];
      await setup({ githubToken: "Skip", vaultRepository: githubVault }, { githubLogin: browserLogin(logins) });
      expect(logins).toEqual([]);
      expect(loadSecrets(homePaths(home)).githubToken).toBeUndefined();
      rmSync(join(home, "vault"), { recursive: true, force: true });
      const lines: string[] = [];
      const asked: SetupQuestion[] = [];
      await setup(
        { githubToken: ["", "a-pasted-token"], vaultRepository: githubVault },
        {
          lines,
          asked,
          githubLogin: () => Promise.reject(new EvaError("github_failed", "The GitHub login was refused.")),
        },
      );
      expect(lines.join("\n")).toContain("The GitHub login was refused.");
      expect(asked.filter((key) => key === "githubToken")).toHaveLength(2);
      expect(loadSecrets(homePaths(home)).githubToken).toBe("a-pasted-token");
    });

    setupTest("a script gets the token question, never the login", async () => {
      const logins: string[] = [];
      const lines: string[] = [];
      await setup(
        { githubToken: "", vaultRepository: githubVault },
        { interactive: false, githubLogin: browserLogin(logins), lines },
      );
      expect(lines.join("\n")).not.toContain("The login lets Eva");
      expect(logins).toEqual([]);
    });

    setupTest("a token pasted at the login question serves a vault on another host", async () => {
      const logins: string[] = [];
      await setup(
        { vaultRepository: "https://git.example.com/you/vault", githubToken: "a-pasted-token" },
        { githubLogin: browserLogin(logins) },
      );
      expect(logins).toEqual([]);
      expect(loadSecrets(homePaths(home)).githubToken).toBe("a-pasted-token");
      expect(loadSettings(homePaths(home)).config.vaultPath).toBe(join(home, "vault"));
    });

    setupTest(
      "the login comes before the vault question: Enter logs in, and skip leaves an SSH vault without it",
      async () => {
        const logins: string[] = [];
        const githubLogin = browserLogin(logins);
        const asked: SetupQuestion[] = [];
        await setup(
          { githubToken: "skip", vaultRepository: "git@github.com:example/vault.git" },
          { githubLogin, asked },
        );
        expect(logins).toEqual([]);
        expect(asked.indexOf("githubToken")).toBeLessThan(asked.indexOf("vaultRepository"));
        rmSync(join(home, "vault"), { recursive: true, force: true });
        await setup({ vaultRepository: "ssh://git@github.com/example/vault.git" }, { githubLogin });
        expect(logins).toEqual(["login"]);
      },
    );

    setupTest("with a ready vault, as in a rerun, Enter skips the login and login starts it", async () => {
      const logins: string[] = [];
      const githubLogin = browserLogin(logins);
      await setup({ githubToken: "skip", vault: existingVault }, { githubLogin });
      await setup({}, { githubLogin });
      expect(logins).toEqual([]);
      await setup({ githubToken: "login" }, { githubLogin });
      expect(logins).toEqual(["login"]);
      expect(loadSecrets(homePaths(home)).githubToken).toBe("gho_browser_token_1");
    });
  });

  describe("the list of repositories after the login", () => {
    const listed = (fullName: string, cloneUrl: string, extra: Record<string, unknown> = {}): unknown => ({
      full_name: fullName,
      clone_url: cloneUrl,
      private: true,
      archived: false,
      continuedFrom: null,
      firstMessageDraft: null,
      ...extra,
    });

    setupTest("the person picks the vault by its number or its name, and a wrong number is asked again", async () => {
      const remote = createGitSandbox();
      try {
        githubApi.list = {
          status: 200,
          body: [listed("you/notes", "https://github.com/you/notes.git"), listed("you/vault", remote.remote)],
        };
        const lines: string[] = [];
        const asked: SetupQuestion[] = [];
        await setup(
          { githubToken: "a-pasted-token", vaultRepository: ["7", "2"] },
          { runner: gitRunner, lines, asked },
        );
        const text = lines.join("\n");
        expect(text).toContain("  0. Create a new vault\n  1. you/notes (private)\n  2. you/vault (private)");
        expect(text).toContain("No repository has the number 7.");
        expect(readFileSync(join(home, "vault", "AGENTS.md"), "utf8")).toContain("# Vault");
        expect(asked).not.toContain("vault");
        rmSync(join(home, "vault"), { recursive: true, force: true });
        await setup({ vaultRepository: "Vault" }, { runner: gitRunner });
        expect(readFileSync(join(home, "vault", "AGENTS.md"), "utf8")).toContain("# Vault");
      } finally {
        remote.dispose();
      }
    });

    setupTest("only the 15 repositories pushed most recently are shown, and a name reaches the others", async () => {
      githubApi.list = {
        status: 200,
        body: Array.from({ length: 20 }, (_, index) =>
          listed(`you/repository-${String(index + 1)}`, `https://github.com/you/repository-${String(index + 1)}.git`),
        ),
      };
      const commands: string[][] = [];
      const recording: ProcessRunner = {
        run: (command, options) => {
          commands.push([...command]);
          return okRunner.run(command, options);
        },
      };
      const lines: string[] = [];
      await setup({ githubToken: "a-pasted-token", vaultRepository: "repository-20" }, { runner: recording, lines });
      expect(lines.join("\n")).toContain("15. you/repository-15");
      expect(lines.join("\n")).not.toContain("16. you/repository-16");
      expect(commands.find((command) => command.includes("clone"))).toContain(
        "https://github.com/you/repository-20.git",
      );
    });

    setupTest(
      "an unknown or shared name is asked again, owner/name reaches any repository, and Enter skips",
      async () => {
        githubApi.list = {
          status: 200,
          body: [
            listed("you/vault", "https://github.com/you/vault.git"),
            listed("team/vault", "https://github.com/team/vault.git"),
          ],
        };
        const commands: string[][] = [];
        const recording: ProcessRunner = {
          run: (command, options) => {
            commands.push([...command]);
            return okRunner.run(command, options);
          },
        };
        const lines: string[] = [];
        await setup(
          { githubToken: "a-pasted-token", vaultRepository: ["vualt", "vault", "old/notes.git"] },
          { runner: recording, lines },
        );
        const text = lines.join("\n");
        expect(text).toContain("No repository is named vualt.");
        expect(text).toContain("Several repositories are named vault: you/vault, team/vault.");
        expect(commands.find((command) => command.includes("clone"))).toContain("https://github.com/old/notes.git");
        expect(commands.some((command) => command.includes("vualt"))).toBe(false);
        rmSync(join(home, "vault"), { recursive: true, force: true });
        rmSync(homePaths(home).config);
        const asked: SetupQuestion[] = [];
        await setup({}, { asked });
        expect(asked).not.toContain("vault");
        expect(asked).not.toContain("createVault");
        expect(loadSettings(homePaths(home)).config.vaultPath).toBeNull();
      },
    );

    setupTest(
      "Enter at the list after a repository that git cannot read means no vault, with no other question",
      async () => {
        const missing = join(home, "no-such-repository");
        const lines: string[] = [];
        const asked: SetupQuestion[] = [];
        await setup(
          { githubToken: "a-pasted-token", vaultRepository: [missing, ""] },
          { runner: gitRunner, lines, asked },
        );
        expect(lines.join("\n")).toContain(`git could not read ${missing}`);
        expect(asked).not.toContain("createVault");
        expect(existsSync(join(home, "vault", "AGENTS.md"))).toBe(false);
      },
    );

    setupTest("a token that cannot list the repositories gets the address question instead", async () => {
      githubApi.list = { status: 403, body: { message: "Resource not accessible by personal access token" } };
      const lines: string[] = [];
      const asked: SetupQuestion[] = [];
      await setup(
        { githubToken: "a-fine-grained-token", vaultRepository: "https://github.com/you/vault" },
        { lines, asked },
      );
      const text = lines.join("\n");
      expect(text).toContain("Eva could not list your GitHub repositories.");
      expect(text).toContain("Resource not accessible by personal access token");
      expect(text).not.toContain("a-fine-grained-token");
      expect(text).not.toContain("0. Create a new vault");
      expect(loadSettings(homePaths(home)).config.vaultPath).toBe(join(home, "vault"));
    });
  });

  setupTest("the GitHub token is saved before the clone, so a failed clone keeps it", async () => {
    const cloneFails: ProcessRunner = {
      run: (command) =>
        Promise.resolve(
          command.includes("clone")
            ? { exitCode: 128, stdout: "", stderr: "network down" }
            : { exitCode: 0, stdout: "", stderr: "" },
        ),
    };
    let caught: unknown;
    try {
      await setup(
        { githubToken: "token-for-the-test", vaultRepository: "https://github.com/example/vault" },
        { runner: cloneFails },
      );
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "git_failed")).toBe(true);
    expect(loadSecrets(homePaths(home)).githubToken).toBe("token-for-the-test");
  });

  setupTest("with no time zone set or answered, setup keeps the computer's own time zone", async () => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    await setup({});
    expect(loadSettings(homePaths(home)).config.timeZone).toBe(detected);
    rmSync(homePaths(home).config);
    await setup({}, { interactive: false });
    expect(loadSettings(homePaths(home)).config.timeZone).toBe(detected);
  });

  setupTest("a rerun while this home's Eva runs keeps her port", async () => {
    const taken = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    try {
      const port = taken.port ?? 0;
      await setup({ port: String(port) }, { interactive: false });
      writeFileSync(homePaths(home).lock, String(process.pid));
      await setup({});
      expect(loadSettings(homePaths(home)).config.port).toBe(port);
    } finally {
      await taken.stop(true);
    }
  });
});
