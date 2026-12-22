import { describe, expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homePaths, loadSecrets, saveSecrets } from "../../../../src/core/settings/home.ts";
import { changeSettings, loadSettings } from "../../../../src/core/settings/settings.ts";
import { runSetup } from "../../../../src/frontends/cli/setup.ts";
import { type SetupQuestion } from "../../../../src/frontends/cli/setup-questions.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import { googleId, home, existingVault, setupTest, setup, useRunSetupHarness } from "./cli-support.ts";
import { okRunner } from "./setup-support.ts";

describe("runSetup", () => {
  useRunSetupHarness();

  describe("each answer is saved at once (#137)", () => {
    setupTest("a change from the web page during setup stays", async () => {
      const paths = homePaths(home);
      await runSetup({
        paths,
        ask: (key) => {
          // The page saves a token and a setting while the terminal waits at this question.
          if (key === "trustedOwners") {
            saveSecrets(paths, { ...loadSecrets(paths), telegramBotToken: "123456:from-the-page" });
            changeSettings(paths, { voice: { language: "es" } });
            return Promise.resolve("owner");
          }
          return Promise.resolve(key === "claudeToken" ? "a-claude-setup-token-value" : "");
        },
        write: () => undefined,
        newToken: () => "generated-token",
        interactive: true,
        runner: okRunner,
        environment: gitEnvironment,
        githubLogin: null,
        platform: "linux",
        userHome: home,
        installEnvironment: gitEnvironment,
        arch: "x64",
      });
      expect(loadSecrets(paths)).toMatchObject({
        telegramBotToken: "123456:from-the-page",
        claudeOauthToken: "a-claude-setup-token-value",
      });
      expect(loadSettings(paths).config.voice.language).toBe("es");
      expect(loadSettings(paths).config.trust.trustedRepositoryOwners).toEqual(["owner"]);
    });

    setupTest("Ctrl+C at a question keeps every answer before it", async () => {
      const failing = runSetup({
        paths: homePaths(home),
        ask: (key) =>
          key === "telegramToken"
            ? Promise.reject(new Error("Ctrl+C"))
            : Promise.resolve(key === "claudeToken" ? "a-claude-setup-token-value" : ""),
        write: () => undefined,
        newToken: () => "generated-token",
        interactive: true,
        runner: okRunner,
        environment: gitEnvironment,
        githubLogin: null,
        platform: "linux",
        userHome: home,
        installEnvironment: gitEnvironment,
        arch: "x64",
      });
      expect(
        await failing.then(
          () => null,
          (error: unknown) => String(error),
        ),
      ).toContain("Ctrl+C");
      expect(loadSecrets(homePaths(home))).toMatchObject({
        claudeOauthToken: "a-claude-setup-token-value",
        localApiToken: "generated-token",
      });
    });

    setupTest("a person is not asked again for a step done already; a script still sets it", async () => {
      saveSecrets(homePaths(home), { claudeOauthToken: "a-saved-token-value" });
      const asked: SetupQuestion[] = [];
      await setup({}, { asked });
      expect(asked).not.toContain("claudeToken");
      expect(asked).toContain("telegramToken");
      await setup({ claudeToken: "a-new-token-value" }, { interactive: false });
      expect(loadSecrets(homePaths(home)).claudeOauthToken).toBe("a-new-token-value");
    });

    setupTest(
      "setup points to Settings for a provider, and a saved provider counts as the Claude login (#1215)",
      async () => {
        const lines: string[] = [];
        await setup({}, { lines });
        expect(lines.join("\n")).toContain("DeepSeek or OpenRouter");
        const paths = homePaths(home);
        changeSettings(paths, {
          engines: {
            claudeCode: {
              provider: {
                baseUrl: "https://api.example.com/anthropic",
                models: { opus: "example-large", sonnet: "example-medium", haiku: "example-small" },
              },
            },
          },
        });
        saveSecrets(paths, { ...loadSecrets(paths), claudeProviderKey: "sk-example" });
        const asked: SetupQuestion[] = [];
        await setup({}, { asked });
        expect(asked).not.toContain("claudeToken");
      },
    );

    setupTest(
      "a ready vault still lets a rerun give the GitHub token, and a half Google client is asked again",
      async () => {
        await setup({ vault: existingVault, googleEmail: "person@example.com", googleClientId: googleId });
        const asked: SetupQuestion[] = [];
        await setup({ githubToken: "ghp_a-token-for-projects" }, { asked });
        expect(asked).not.toContain("vaultRepository");
        expect(loadSecrets(homePaths(home)).githubToken).toBe("ghp_a-token-for-projects");
        expect(asked).toContain("googleClientSecret");
      },
    );

    setupTest("a ready vault offers the GitHub browser login for private projects", async () => {
      await setup({ vault: existingVault }, { interactive: false });
      await setup(
        { githubToken: "login" },
        {
          githubLogin: (show) => (
            show("ABCD-1234", "https://github.com/login/device"),
            Promise.resolve("gho_from_browser")
          ),
        },
      );
      expect(loadSecrets(homePaths(home)).githubToken).toBe("gho_from_browser");
    });

    setupTest("an existing vault keeps its own shared settings", async () => {
      mkdirSync(join(existingVault, ".eva", "settings"), { recursive: true });
      writeFileSync(
        join(existingVault, ".eva", "settings", "settings.json"),
        JSON.stringify({ updates: { frequency: "weekly" } }),
      );
      await setup({ vault: existingVault }, { interactive: false });
      expect(loadSettings(homePaths(home)).config.updates.frequency).toBe("weekly");
    });

    setupTest("a script's engine answer wins over the engine that a vault brings", async () => {
      mkdirSync(join(existingVault, ".eva", "settings"), { recursive: true });
      writeFileSync(
        join(existingVault, ".eva", "settings", "settings.json"),
        JSON.stringify({ engines: { default: "claude-code" } }),
      );
      await setup({ vault: existingVault, engine: "pi" }, { interactive: false });
      expect(loadSettings(homePaths(home)).config.engines.default).toBe("pi");
    });

    setupTest("setup reports whether it changed anything after Eva started", async () => {
      const run = (
        answers: Partial<Record<SetupQuestion, string>>,
      ): Promise<{ changedAfterStart: boolean; finishOnPage: boolean }> =>
        runSetup({
          paths: homePaths(home),
          ask: (key) => Promise.resolve(answers[key] ?? ""),
          write: () => undefined,
          newToken: () => "generated-token",
          interactive: true,
          runner: okRunner,
          environment: gitEnvironment,
          githubLogin: null,
          platform: "linux",
          userHome: home,
          installEnvironment: gitEnvironment,
          arch: "x64",
          afterEssentials: () => Promise.resolve("terminal"),
        });
      expect(await run({ claudeToken: "a-claude-setup-token-value" })).toEqual({
        changedAfterStart: true,
        finishOnPage: false,
      });
      // Every step is done now, so a rerun saves nothing.
      expect(await run({})).toEqual({ changedAfterStart: false, finishOnPage: false });
    });

    setupTest("a person who finishes on the web page gets no more questions here", async () => {
      const asked: SetupQuestion[] = [];
      const lines: string[] = [];
      const result = await runSetup({
        paths: homePaths(home),
        ask: (key) => {
          asked.push(key);
          return Promise.resolve("");
        },
        write: (line) => lines.push(line),
        newToken: () => "generated-token",
        interactive: true,
        runner: okRunner,
        environment: gitEnvironment,
        githubLogin: null,
        platform: "linux",
        userHome: home,
        installEnvironment: gitEnvironment,
        arch: "x64",
        afterEssentials: () => Promise.resolve("page"),
      });
      expect(result).toEqual({ changedAfterStart: false, finishOnPage: true });
      expect(asked).toEqual([]);
      expect(lines.join("\n")).not.toContain("Setup is over.");
    });
  });
});
