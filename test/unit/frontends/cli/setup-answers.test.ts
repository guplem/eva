import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadGitHubAccount, saveGitHubAccount } from "../../../../src/core/instance/commit-identity.ts";
import { defaultConfig, homePaths, loadSecrets } from "../../../../src/core/settings/home.ts";
import { loadSettings } from "../../../../src/core/settings/settings.ts";
import { setupEnvironmentNames, type SetupQuestion } from "../../../../src/frontends/cli/setup-questions.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { readVaultKey } from "../../../../src/core/vault/secret-state.ts";
import { unlockVaultKey } from "../../../../src/core/vault/vault-crypto.ts";
import { type ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import {
  googleId,
  home,
  existingVault,
  setupTest,
  githubApi,
  emptyRepository,
  gitRunner,
  vaultPassword,
  setup,
  useRunSetupHarness,
} from "./cli-support.ts";

describe("runSetup", () => {
  useRunSetupHarness();

  setupTest("writes the answers to the config and the secrets, and creates the local API token", async () => {
    await setup(
      { vault: existingVault, timeZone: "Europe/Madrid", port: "7421", trustedOwners: "owner, other" },
      { interactive: false },
    );
    expect(loadSettings(homePaths(home)).config).toMatchObject({
      vaultPath: existingVault,
      timeZone: "Europe/Madrid",
      port: 7421,
      trust: { trustedRepositoryOwners: ["owner", "other"] },
    });
    expect(loadSecrets(homePaths(home))).toEqual({ localApiToken: "generated-token" });
  });

  setupTest("an empty answer keeps the current value, and a Claude token is stored as a secret", async () => {
    await setup({ claudeToken: "a-claude-setup-token-value" });
    expect(loadSettings(homePaths(home)).config.port).toBe(defaultConfig.port);
    expect(loadSecrets(homePaths(home)).claudeOauthToken).toBe("a-claude-setup-token-value");
  });

  setupTest(
    "a vault that a newer Eva migrated can refuse the settings, but the typed tokens stay saved (#119)",
    async () => {
      mkdirSync(join(existingVault, ".eva"));
      writeFileSync(
        join(existingVault, ".eva", "migrations.json"),
        JSON.stringify({ applied: [{ id: "2099-01-01-from-the-future", at: "", version: "9.0.0" }] }),
      );
      let caught: unknown = null;
      try {
        await setup(
          { vault: existingVault, timeZone: "Europe/Madrid", telegramToken: "123456:telegram-token-value" },
          { interactive: false },
        );
      } catch (error) {
        caught = error;
      }
      expect(isEvaError(caught, "vault_ahead")).toBe(true);
      expect(loadSecrets(homePaths(home)).telegramBotToken).toBe("123456:telegram-token-value");
    },
  );

  setupTest("a Telegram token is stored as a secret", async () => {
    await setup({ telegramToken: "123456:telegram-token-value" });
    expect(loadSecrets(homePaths(home)).telegramBotToken).toBe("123456:telegram-token-value");
  });

  setupTest("Google and voice answers reach the config and the secrets", async () => {
    await setup({
      googleEmail: "person@example.com",
      googleClientId: googleId,
      googleClientSecret: "client-secret",
      voiceModel: "/models/ggml-base.bin",
    });
    const config = loadSettings(homePaths(home)).config;
    expect(config.google.email).toBe("person@example.com");
    expect(config.voice.modelPath).toBe("/models/ggml-base.bin");
    const again: string[] = [];
    await setup({}, { lines: again });
    expect(again.join("\n")).not.toContain("each Google step");
    expect(loadSecrets(homePaths(home))).toMatchObject({
      googleOauthClientId: googleId,
      googleOauthClientSecret: "client-secret",
    });
  });

  setupTest(
    "a Google client id pasted as a link is saved bare; one that is no client id is not saved (#323)",
    async () => {
      await setup({
        googleEmail: "person@example.com",
        googleClientId: `https://${googleId}/`,
        googleClientSecret: " x ",
      });
      expect(loadSecrets(homePaths(home))).toMatchObject({
        googleOauthClientId: googleId,
        googleOauthClientSecret: "x",
      });
      const lines: string[] = [];
      rmSync(homePaths(home).secrets, { force: true });
      await setup({ googleEmail: "person@example.com", googleClientId: "GOCSPX-not-an-id" }, { lines });
      expect(lines.join("\n")).toContain("not a Google client id");
      expect(loadSecrets(homePaths(home)).googleOauthClientId).toBeUndefined();
    },
  );

  setupTest("without a Google account, the OAuth client is not asked", async () => {
    const lines: string[] = [];
    await setup({ googleClientId: googleId }, { lines });
    expect(lines.join("\n")).toContain("Settings on Eva's page show each Google step");
    expect(loadSecrets(homePaths(home)).googleOauthClientId).toBeUndefined();
  });

  setupTest("setup asks no default engine; a script still sets it, and a wrong one stops the script", async () => {
    const asked: SetupQuestion[] = [];
    await setup({ engine: "pi" }, { asked });
    expect(asked).not.toContain("engine");
    expect(loadSettings(homePaths(home)).config.engines.default).toBe("claude-code");
    await setup({ engine: "pi" }, { interactive: false });
    expect(loadSettings(homePaths(home)).config.engines.default).toBe("pi");
    let caught: unknown;
    try {
      await setup({ engine: "codex" }, { interactive: false });
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "config_invalid")).toBe(true);
  });

  setupTest("the default engine follows the login, and Claude Code stays when both have one", async () => {
    const piLogin = (): void => {
      mkdirSync(join(home, "engines", "pi-agent"), { recursive: true });
      writeFileSync(join(home, "engines", "pi-agent", "auth.json"), JSON.stringify({ openai: { type: "oauth" } }));
    };
    const lines: string[] = [];
    piLogin();
    await setup({}, { lines });
    expect(loadSettings(homePaths(home)).config.engines.default).toBe("pi");
    expect(lines.join("\n")).toContain("Eva uses pi");
    // A Claude token now: the person chose nothing on the web page, but pi stays, as the default has a login.
    await setup({ claudeToken: "a-claude-setup-token-value" });
    expect(loadSettings(homePaths(home)).config.engines.default).toBe("pi");
    rmSync(join(home, "engines", "pi-agent"), { recursive: true });
    await setup({});
    expect(loadSettings(homePaths(home)).config.engines.default).toBe("claude-code");
    // The instance's own Claude Code login counts as much as a token.
    rmSync(join(home, "secrets.json"));
    mkdirSync(join(home, "engines", "claude"), { recursive: true });
    writeFileSync(join(home, "engines", "claude", ".credentials.json"), "{}");
    piLogin();
    await setup({});
    expect(loadSettings(homePaths(home)).config.engines.default).toBe("claude-code");
  });
});

describe("runSetup", () => {
  useRunSetupHarness();

  setupTest("a Telegram chat id skips the pairing code; a wrong one is refused", async () => {
    const lines: string[] = [];
    await setup({ telegramToken: "123456:telegram-token-value", telegramChatId: "my chat" }, { lines });
    expect(lines.join("\n")).toContain("whole number");
    await setup({ telegramChatId: "12345" });
    expect(loadSettings(homePaths(home)).config.telegram.allowedChatId).toBe(12345);
    let caught: unknown;
    try {
      await setup({ telegramChatId: "my chat" }, { interactive: false });
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "config_invalid")).toBe(true);
  });

  // A group id saves no person, so any member of the group could act and press Allow.
  setupTest("a group chat id is refused: a group pairs with the code sent in it", async () => {
    const lines: string[] = [];
    await setup({ telegramToken: "123456:telegram-token-value", telegramChatId: "-100123" }, { lines });
    expect(loadSettings(homePaths(home)).config.telegram.allowedChatId).toBeNull();
    expect(lines.join("\n")).toContain("send the pairing code in the group");
    let caught: unknown;
    try {
      await setup({ telegramChatId: "-100123" }, { interactive: false });
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "config_invalid")).toBe(true);
  });

  setupTest("a person is not asked for the port: setup takes a free one", async () => {
    const asked: SetupQuestion[] = [];
    await setup({ port: "7500" }, { asked });
    expect(asked).not.toContain("port");
    expect(loadSettings(homePaths(home)).config.port).not.toBe(7500);
  });

  setupTest("without a person to ask, a bad port stops setup", async () => {
    let caught: unknown;
    try {
      await setup({ port: "high" }, { interactive: false });
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "config_invalid")).toBe(true);
  });

  setupTest(
    "Create a new vault makes a private repository through the GitHub API and pushes the template, with no gh",
    async () => {
      const bare = emptyRepository("my-vault");
      githubApi.create = (name) => ({
        status: 201,
        body: { full_name: `you/${name}`, clone_url: bare, private: true },
      });
      const commands: string[][] = [];
      const recordingRunner: ProcessRunner = {
        run: (command, options) => {
          commands.push([...command]);
          return gitRunner.run(command, options);
        },
      };
      const lines: string[] = [];
      const asked: SetupQuestion[] = [];
      await setup(
        {
          githubToken: "a-pasted-token",
          vaultRepository: "0",
          name: "Alex",
          notesLanguage: "Catalan",
          topics: "Work, music",
          githubRepository: "my-vault",
        },
        { runner: recordingRunner, lines, asked },
      );
      const newVault = join(home, "vault");
      const about = readFileSync(join(newVault, "Life", "About me.md"), "utf8");
      expect(about).toContain("# About Alex");
      expect(about).toContain("- Work\n- music\n");
      // The answer language goes to the vault's settings, with this computer's time zone (#770).
      const settings = JSON.parse(readFileSync(join(newVault, ".eva", "settings", "settings.json"), "utf8")) as Record<
        string,
        unknown
      >;
      expect(settings["language"]).toBe("English");
      expect(settings["timeZone"]).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
      expect(readFileSync(join(newVault, "AGENTS.md"), "utf8")).toContain("**Write all notes in Catalan,**");
      // Before the questions, the person sees each folder of the new vault, and how to change them.
      const said = lines.join("\n");
      expect(said).toContain("Principles/");
      expect(said).toContain("Projects/");
      expect(said).toContain("ask Eva");
      // "0" already answers both questions: a new vault, in Eva's home.
      expect(asked).not.toContain("createVault");
      expect(asked).not.toContain("vault");
      expect(githubApi.created).toEqual(["my-vault"]);
      // gh only checks the instance's own login, after the install check; the vault needs none of it.
      expect(
        commands
          .filter((command) => command[0] === "gh" && command[1] !== "--version")
          .every((command) => command[1] === "auth"),
      ).toBe(true);
      expect(lines.join("\n")).toContain("Created the private repository you/my-vault.");
      const pushed = Bun.spawnSync(["git", "log", "--format=%s", "main"], { cwd: bare, env: gitEnvironment });
      expect(pushed.stdout.toString()).toContain("Start the vault");
    },
  );

  setupTest(
    "a refused new vault leaves the folder empty, and a name that exists asks again, or takes an address",
    async () => {
      const emptyFolder = join(home, "empty");
      await setup({ vault: emptyFolder, createVault: "no" });
      expect(existsSync(join(emptyFolder, "AGENTS.md"))).toBe(false);
      githubApi.create = () => ({
        status: 422,
        body: { message: "Repository creation failed.", errors: [{ message: "name already exists on this account" }] },
      });
      const bare = emptyRepository("made-by-hand");
      const lines: string[] = [];
      await setup(
        {
          githubToken: "a-pasted-token",
          vaultRepository: "0",
          githubRepository: ["vault", pathToFileURL(bare).href],
        },
        { runner: gitRunner, lines },
      );
      const text = lines.join("\n");
      expect(text).toContain("name already exists on this account");
      expect(text).toContain("create an empty private repository on github.com, and paste its address");
      expect(text).toContain(`Pushed the vault to ${pathToFileURL(bare).href}.`);
      expect(githubApi.created).toEqual(["vault"]);
    },
  );

  setupTest(
    "a push that fails after the create pushes to the same repository on a retry with the same name",
    async () => {
      const bare = emptyRepository("vault");
      githubApi.create = (name) => ({
        status: 201,
        body: { full_name: `you/${name}`, clone_url: pathToFileURL(bare).href, private: true },
      });
      let pushes = 0;
      const firstPushFails: ProcessRunner = {
        run: (command, options) => {
          if (command.includes("push") && (pushes += 1) === 1)
            return Promise.resolve({ exitCode: 128, stdout: "", stderr: "network down" });
          return gitRunner.run(command, options);
        },
      };
      const lines: string[] = [];
      await setup(
        { githubToken: "a-pasted-token", vaultRepository: "0", githubRepository: ["vault", "vault"] },
        { runner: firstPushFails, lines },
      );
      expect(lines.join("\n")).toContain("Type the same name to push again");
      expect(githubApi.created).toEqual(["vault"]);
      const pushed = Bun.spawnSync(["git", "log", "--format=%s", "main"], { cwd: bare, env: gitEnvironment });
      expect(pushed.stdout.toString()).toContain("Start the vault");
    },
  );

  setupTest(
    "a new vault asks for its password twice, asks again after a mistake, and keeps the key (#707)",
    async () => {
      const lines: string[] = [];
      const vault = join(home, "with-key");
      await setup(
        {
          githubToken: "",
          vault,
          createVault: "y",
          vaultPassword: ["a long vault password", vaultPassword],
          vaultPasswordAgain: ["a long vault passw0rd", vaultPassword],
        },
        { runner: gitRunner, lines },
      );
      expect(lines.join("\n")).toContain("The two passwords are not the same.");
      expect(lines.join("\n")).toContain("Nobody can recover a lost password");
      const key = readVaultKey(vault);
      expect(key).not.toBeNull();
      if (key !== null) expect(await unlockVaultKey(key, vaultPassword)).toBeDefined();
    },
  );

  setupTest("a script with a short vault password stops setup and makes no vault (#707)", async () => {
    const vault = join(home, "short");
    let caught: unknown = null;
    try {
      await setup(
        { githubToken: "", vault, createVault: "y", vaultPassword: "short", vaultPasswordAgain: "short" },
        { interactive: false, runner: gitRunner },
      );
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "vault_password_invalid")).toBe(true);
    expect(existsSync(join(vault, ".git"))).toBe(false);
  });

  setupTest("a new vault with no GitHub login stays local, and a rerun offers the push again", async () => {
    const lines: string[] = [];
    await setup({ githubToken: "", vault: join(home, "local"), createVault: "y" }, { runner: gitRunner, lines });
    expect(lines.join("\n")).toContain("To keep the vault in a private GitHub repository, log in to GitHub");
    const bare = emptyRepository("later");
    const asked: SetupQuestion[] = [];
    await setup(
      { githubToken: "a-pasted-token", githubRepository: pathToFileURL(bare).href },
      { runner: gitRunner, asked },
    );
    expect(asked).toContain("githubRepository");
    const pushed = Bun.spawnSync(["git", "log", "--format=%s", "main"], { cwd: bare, env: gitEnvironment });
    expect(pushed.stdout.toString()).toContain("Start the vault");
    // Once pushed, a rerun asks no more.
    asked.length = 0;
    await setup({}, { runner: gitRunner, asked });
    expect(asked).not.toContain("githubRepository");
  });

  setupTest("a script with a token makes the new vault's repository through the GitHub API too", async () => {
    const bare = emptyRepository("scripted");
    githubApi.create = (name) => ({ status: 201, body: { full_name: `you/${name}`, clone_url: bare, private: true } });
    await setup(
      { githubToken: "a-script-token", vault: join(home, "scripted"), createVault: "y", githubRepository: "scripted" },
      { interactive: false, runner: gitRunner },
    );
    expect(githubApi.created).toEqual(["scripted"]);
    const pushed = Bun.spawnSync(["git", "log", "--format=%s", "main"], { cwd: bare, env: gitEnvironment });
    expect(pushed.stdout.toString()).toContain("Start the vault");
    // The first commit carries the account's name, not the computer user's git settings.
    const author = Bun.spawnSync(["git", "log", "-1", "--format=%an <%ae>", "main"], {
      cwd: bare,
      env: gitEnvironment,
    });
    expect(author.stdout.toString().trim()).toBe("Example User <1234+example-user@users.noreply.github.com>");
  });

  setupTest("a setup with a new token never keeps the old account when GitHub does not answer", async () => {
    saveGitHubAccount(homePaths(home), { id: 1, login: "old-account", name: "Old Account" });
    githubApi.user = { status: 401, body: { message: "Bad credentials" } };
    await setup({ vault: existingVault, githubToken: "a-new-token" });
    expect(loadSecrets(homePaths(home)).githubToken).toBe("a-new-token");
    expect(loadGitHubAccount(homePaths(home))).toBeNull();
  });

  setupTest(
    "each instance hears about its own engine logins in the AI login step, and gets a login report at the end",
    async () => {
      const lines: string[] = [];
      const ghEnvironments: Readonly<Record<string, string>>[] = [];
      const runner: ProcessRunner = {
        run: (command, options) => {
          if (command[0] === "gh" && command[1] !== "--version") ghEnvironments.push(options.environment);
          return Promise.resolve({ exitCode: command[0] === "gh" ? 1 : 0, stdout: "", stderr: "not logged in" });
        },
      };
      const emptyFolder = join(home, "empty");
      await setup(
        { vault: emptyFolder, createVault: "y", githubRepository: "my-vault", claudeToken: "a-claude-token" },
        { lines, runner },
      );
      const ghFolder = join(home, "engines", "gh");
      const firstStep = lines.findIndex((line) => line.includes("keeps her own logins"));
      // The login steps come under their own step, before its first question.
      expect(firstStep).toBeGreaterThan(lines.indexOf("Step 7 of 9: AI login"));
      expect(lines.indexOf("Step 7 of 9: AI login")).toBeGreaterThan(-1);
      expect(firstStep).toBeLessThan(lines.indexOf("Step 8 of 9: Telegram (optional)"));
      expect(lines.join("\n")).toContain(`GH_CONFIG_DIR='${ghFolder}' gh auth login --insecure-storage`);
      // The gh login check uses this instance's gh folder.
      expect(ghEnvironments.length).toBeGreaterThan(0);
      expect(ghEnvironments.every((environment) => environment["GH_CONFIG_DIR"] === ghFolder)).toBe(true);
      expect(lines.join("\n")).toContain("- Claude: token saved.");
      expect(lines.join("\n")).toContain("- GitHub: not logged in.");
    },
  );

  setupTest(
    "a missing Claude token names how to run setup again: this Eva for a person, the variable for a script",
    async () => {
      const lines: string[] = [];
      await setup({}, { lines });
      expect(lines.join("\n")).toContain("run `eva --instance test setup` again");
      const scriptLines: string[] = [];
      await setup({}, { lines: scriptLines, interactive: false });
      expect(scriptLines.join("\n")).not.toContain("Setup keeps going");
      expect(scriptLines.join("\n")).toContain("run setup again with the token in EVA_CLAUDE_TOKEN");
    },
  );

  setupTest("each question has its own environment variable for --non-interactive", () => {
    const names = Object.values(setupEnvironmentNames);
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((name) => name.startsWith("EVA_"))).toBe(true);
  });
});
