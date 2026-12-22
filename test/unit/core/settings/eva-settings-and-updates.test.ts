import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Eva } from "../../../../src/core/eva.ts";
import { defaultConfig, engineFolders, homePaths } from "../../../../src/core/settings/home.ts";
import { changeSettings, loadSettings, vaultSettingsPath } from "../../../../src/core/settings/settings.ts";
import { saveGitHubAccount } from "../../../../src/core/instance/commit-identity.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import type { EnginePort } from "../../../../src/shared/engine-port.ts";
import type { PermissionContext } from "../../../../src/shared/permissions.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { gitEnvironment } from "../../../support/git-sandbox.ts";
import { sandbox, vault, home, eva, engine, useEvaWithExampleProject } from "../../../support/eva-example-project.ts";

useEvaWithExampleProject();

describe("settings", () => {
  test("the public settings hold the config and only whether each secret is set", () => {
    const settings = eva.settings.public();
    expect(settings.config.vaultPath).toBe(vault);
    expect(settings.secretsSet).toEqual({
      telegramBotToken: true,
      claudeOauthToken: false,
      claudeProviderKey: false,
      githubToken: false,
      localApiToken: false,
      googleOauthClientId: false,
      googleOauthClientSecret: false,
    });
    expect(JSON.stringify(settings)).not.toContain("abc-telegram-token-value");
  });

  test("an update is checked, saved, and asks for a restart", () => {
    const result = eva.settings.update({ timeZone: "Europe/Madrid", sync: { enabled: true, sweepSeconds: 120 } });
    expect(result).toEqual({ saved: true, restartNeeded: true });
    expect(loadSettings(homePaths(home)).config).toMatchObject({
      timeZone: "Europe/Madrid",
      sync: { sweepSeconds: 120 },
      vaultPath: vault,
    });
  });

  test("a saved secret is redacted, kept apart from the others, and used by the next check", async () => {
    writeFileSync(homePaths(home).secrets, JSON.stringify({ localApiToken: "local-token-value" }));
    expect(await eva.settings.saveSecret("claudeOauthToken", "  sk-ant-oat-new-token-value  ")).toEqual({
      saved: true,
      restartNeeded: true,
    });
    const saved = JSON.parse(readFileSync(homePaths(home).secrets, "utf-8")) as Record<string, string>;
    expect(saved).toEqual({ localApiToken: "local-token-value", claudeOauthToken: "sk-ant-oat-new-token-value" });
    expect(eva.settings.public().secretsSet.claudeOauthToken).toBe(true);
    expect(JSON.stringify(eva.settings.public())).not.toContain("new-token-value");
    expect(eva.redact("token sk-ant-oat-new-token-value")).not.toContain("new-token-value");
    await eva.checks.run("claude-code");
    expect(engine.requests.at(-1)?.environment["CLAUDE_CODE_OAUTH_TOKEN"]).toBe("sk-ant-oat-new-token-value");
    await eva.settings.saveSecret("claudeOauthToken", null);
    expect(eva.settings.public().secretsSet.claudeOauthToken).toBe(false);
    expect(JSON.parse(readFileSync(homePaths(home).secrets, "utf-8"))).toEqual({ localApiToken: "local-token-value" });
    const refused = await eva.settings.saveSecret("githubToken", "   ").then(
      () => "saved",
      (error: unknown) => String(error),
    );
    expect(refused).toContain("empty");
  });

  test("the page saves a provider and its key, and the next check uses them (#1215)", async () => {
    const provider = {
      baseUrl: "https://api.example.com/anthropic",
      models: { opus: "example-large", sonnet: "example-medium", haiku: "example-small" },
    };
    expect(eva.settings.update({ engines: { claudeCode: { provider } } }).restartNeeded).toBe(true);
    expect(await eva.settings.saveSecret("claudeProviderKey", "sk-example-provider-key")).toEqual({
      saved: true,
      restartNeeded: true,
    });
    expect(eva.settings.public().secretsSet.claudeProviderKey).toBe(true);
    expect(eva.redact("key sk-example-provider-key")).not.toContain("provider-key");
    await eva.checks.run("claude-code");
    expect(engine.requests.at(-1)?.environment["ANTHROPIC_AUTH_TOKEN"]).toBe("sk-example-provider-key");
    expect(engine.requests.at(-1)?.environment["ANTHROPIC_BASE_URL"]).toBe("https://api.example.com/anthropic");
  });

  test("a Google client id pasted as a link is saved bare, and one that is no client id is refused (#323)", async () => {
    const id = "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com";
    await eva.settings.saveSecret("googleOauthClientId", `https://${id}/`);
    await eva.settings.saveSecret("googleOauthClientSecret", ' "GOCSPX-abc" ');
    const saved = JSON.parse(readFileSync(homePaths(home).secrets, "utf-8")) as Record<string, string>;
    expect(saved["googleOauthClientId"]).toBe(id);
    expect(saved["googleOauthClientSecret"]).toBe("GOCSPX-abc");
    const refused = await eva.settings.saveSecret("googleOauthClientId", "GOCSPX-abc").then(
      () => "saved",
      (error: unknown) => String(error),
    );
    expect(refused).toContain("not a Google client id");
    const after = JSON.parse(readFileSync(homePaths(home).secrets, "utf-8")) as Record<string, string>;
    expect(after["googleOauthClientId"]).toBe(id);
  });

  test("the setup state names the vault's remote, the Telegram pairing and the engines found", async () => {
    expect(await eva.setup.state()).toMatchObject({
      vaultRemote: sandbox.remote,
      telegram: { paired: false, pairingCode: null },
      engines: ["claude-code"],
    });
    mkdirSync(homePaths(home).stateFolder, { recursive: true });
    writeFileSync(homePaths(home).telegramPairingCode, "EVA-1234ABCD\n");
    expect((await eva.setup.state()).telegram).toEqual({ paired: false, pairingCode: "EVA-1234ABCD" });
    // Without a bot token no bot reads the code, so an old code file must not show.
    await eva.settings.saveSecret("telegramBotToken", null);
    expect((await eva.setup.state()).telegram).toEqual({ paired: false, pairingCode: null });
    sandbox.git(vault, "remote", "set-url", "origin", "https://x-access-token:secret@github.com/example/vault.git");
    expect((await eva.setup.state()).vaultRemote).toBe("https://github.com/example/vault.git");
  });

  test("the setup progress reads what Eva knows, and keeps the last result of each Test", async () => {
    const steps = (await eva.setup.state()).progress;
    expect(steps.find((step) => step.key === "vault")?.state).toBe("done");
    expect(steps.find((step) => step.key === "engine")?.state).toBe("missing");
    expect(eva.status().setupMissing).toBe(steps.filter((step) => step.state === "missing").length);
    expect(eva.status().chatBlocker).toBe("engine");
    await eva.settings.saveSecret("claudeOauthToken", "sk-ant-oat-a-token-value");
    // The engine reads the token at start, so a chat still cannot answer before a restart.
    expect(eva.status().chatBlocker).toBe("restart");
    await eva.settings.saveSecret("telegramBotToken", null);
    await eva.checks.run("telegram");
    const after = (await eva.setup.state()).progress;
    expect(after.find((step) => step.key === "engine")?.state).toBe("done");
    expect(after.find((step) => step.key === "telegram")?.lastCheck).toMatchObject({
      ok: false,
      detail: expect.stringContaining("No Telegram bot token") as string,
    });
  });

  test("the voice model applies with no restart: each note reads it (#1236)", () => {
    expect(eva.settings.update({ voice: { modelPath: join(home, "voice", "ggml-small-q5_1.bin") } })).toEqual({
      saved: true,
      restartNeeded: false,
    });
  });

  test("the dismissed Telegram step is a machine setting that applies with no restart (#920)", async () => {
    const skipped = async (): Promise<boolean | undefined> =>
      (await eva.setup.state()).progress.find((step) => step.key === "telegram")?.skipped;
    await eva.settings.saveSecret("telegramBotToken", null);
    expect(await skipped()).toBe(false);
    expect(eva.settings.update({ telegram: { setupDismissed: true } })).toEqual({ saved: true, restartNeeded: false });
    expect(await skipped()).toBe(true);
    const machine = JSON.parse(readFileSync(homePaths(home).config, "utf-8")) as { telegram?: unknown };
    expect(machine.telegram).toMatchObject({ setupDismissed: true });
    expect(readFileSync(vaultSettingsPath(vault), "utf-8")).not.toContain("setupDismissed");
    await eva.settings.saveSecret("telegramBotToken", "123:abc-telegram-token-value");
    expect(await skipped()).toBe(false);
  });

  test("an old config.json with the removed task app command still loads, and a save drops it (#1420)", () => {
    const configFile = homePaths(home).config;
    const machine = (existsSync(configFile) ? JSON.parse(readFileSync(configFile, "utf-8")) : {}) as object;
    writeFileSync(configFile, JSON.stringify({ ...machine, vaultPath: vault, taskApp: { command: ["task-feed"] } }));
    eva.settings.update({ telegram: { setupDismissed: true } });
    const saved = JSON.parse(readFileSync(configFile, "utf-8")) as Record<string, unknown>;
    expect(saved["vaultPath"]).toBe(vault);
    expect("taskApp" in saved).toBe(false);
    expect("taskApp" in defaultConfig).toBe(false);
  });

  test("a provider saved after the start needs a restart: the running engine has none (#1215)", async () => {
    writeFileSync(homePaths(home).secrets, JSON.stringify({ claudeProviderKey: "sk-example-running-key" }));
    const running = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: { claudeProviderKey: "sk-example-running-key" },
      engines: [new FakeEngine()],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
    });
    try {
      expect((await running.setup.state()).restartNeeded).toBe(false);
      expect(running.status().chatBlocker).toBe("engine");
      running.settings.update({
        engines: {
          claudeCode: {
            provider: {
              baseUrl: "https://api.example.com/anthropic",
              models: { opus: "example-large", sonnet: "example-medium", haiku: "example-small" },
            },
          },
        },
      });
      expect(running.status().chatBlocker).toBe("restart");
      // The page shows its restart banner for the new provider.
      expect((await running.setup.state()).restartNeeded).toBe(true);
    } finally {
      running.stop();
    }
  });

  test("a chat keeps working when the files lose the token that the running engine holds", () => {
    const running = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: { claudeOauthToken: "sk-ant-oat-running-token" },
      engines: [new FakeEngine()],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
    });
    try {
      expect(running.status().chatBlocker).toBeNull();
    } finally {
      running.stop();
    }
  });

  test("the setup state says when Eva needs a restart to use a token that the files hold", async () => {
    writeFileSync(homePaths(home).secrets, JSON.stringify({ telegramBotToken: "123:abc-telegram-token-value" }));
    expect((await eva.setup.state()).restartNeeded).toBe(false);
    writeFileSync(
      homePaths(home).secrets,
      JSON.stringify({ telegramBotToken: "123:abc-telegram-token-value", claudeOauthToken: "sk-ant-oat-new" }),
    );
    expect((await eva.setup.state()).restartNeeded).toBe(true);
  });

  test("a step that `eva setup` saves in the files shows as done at once, with no restart", async () => {
    const engineStep = async (): Promise<string | undefined> =>
      (await eva.setup.state()).progress.find((step) => step.key === "engine")?.state;
    expect(await engineStep()).toBe("missing");
    writeFileSync(homePaths(home).secrets, JSON.stringify({ claudeOauthToken: "sk-ant-oat-from-the-terminal" }));
    expect(await engineStep()).toBe("done");
  });

  test("the instance's own Claude Code login and pi login count as an engine login", async () => {
    mkdirSync(join(home, "engines", "pi-agent"), { recursive: true });
    writeFileSync(join(home, "engines", "pi-agent", "auth.json"), JSON.stringify({ openai: {} }));
    expect((await eva.setup.state()).progress.find((step) => step.key === "engine")?.state).toBe("missing");
    mkdirSync(join(home, "engines", "claude"), { recursive: true });
    writeFileSync(join(home, "engines", "claude", ".credentials.json"), "{}");
    expect((await eva.setup.state()).progress.find((step) => step.key === "engine")?.state).toBe("done");
    // Claude Code reads its own login at each turn, so the chat needs no restart.
    expect(eva.status().chatBlocker).toBeNull();
  });

  test("a settings change keeps a Telegram pairing that the bot saved meanwhile", () => {
    eva.settings.update({ timeZone: "UTC" });
    changeSettings(homePaths(home), { telegram: { allowedChatId: 4242, allowedUserId: 7 } });
    eva.settings.update({ timeZone: "Europe/Madrid" });
    expect(loadSettings(homePaths(home)).config.telegram).toMatchObject({ allowedChatId: 4242, allowedUserId: 7 });
  });

  test("with a broken vault settings file, a change keeps the vault's values from memory", () => {
    eva.settings.update({ updates: { frequency: "off" } });
    writeFileSync(vaultSettingsPath(vault), "{ not json");
    eva.settings.update({ sync: { pullIntervalMinutes: 15 } });
    expect(eva.settings.public().config.updates.frequency).toBe("off");
    expect(readFileSync(vaultSettingsPath(vault), "utf-8")).toContain('"frequency": "off"');
  });

  test("an invalid update is refused and nothing is saved", () => {
    expect(() => eva.settings.update({ port: 5 })).toThrow("port");
  });

  test("the outward action levels live in the vault and apply with no restart (#914)", () => {
    expect(eva.settings.update({ outwardActions: { pushCode: "allow" } })).toEqual({
      saved: true,
      restartNeeded: false,
    });
    expect(eva.settings.public().config.outwardActions).toMatchObject({ pushCode: "allow", github: "ask" });
    const saved = JSON.parse(readFileSync(vaultSettingsPath(vault), "utf-8")) as { outwardActions?: unknown };
    expect(saved.outwardActions).toMatchObject({ pushCode: "allow" });
  });

  test("the widget check interval lives in the vault and applies with no restart", () => {
    expect(eva.settings.public().config.widgets.checkIntervalMinutes).toBe(30);
    expect(eva.settings.update({ widgets: { checkIntervalMinutes: 120 } })).toEqual({
      saved: true,
      restartNeeded: false,
    });
    const saved = JSON.parse(readFileSync(vaultSettingsPath(vault), "utf-8")) as { widgets?: unknown };
    expect(saved.widgets).toEqual({ checkIntervalMinutes: 120 });
    expect(() => eva.settings.update({ widgets: { checkIntervalMinutes: 2 } })).toThrow("checkIntervalMinutes");
  });

  test("the interval of Eva's work lives in the vault and applies with no restart (#1415)", () => {
    expect(eva.settings.public().config.evaWork.intervalMinutes).toBe(10);
    expect(eva.settings.update({ evaWork: { intervalMinutes: 30 } })).toEqual({ saved: true, restartNeeded: false });
    const saved = JSON.parse(readFileSync(vaultSettingsPath(vault), "utf-8")) as { evaWork?: unknown };
    expect(saved.evaWork).toEqual({ intervalMinutes: 30 });
    expect(() => eva.settings.update({ evaWork: { intervalMinutes: 0 } })).toThrow("intervalMinutes");
  });

  test("the format settings live in the vault and apply with no restart (#770)", () => {
    const config = eva.settings.public().config;
    expect([config.language, config.units, config.clock, config.weekStart]).toEqual([null, null, null, null]);
    expect(eva.settings.update({ language: "Spanish", units: "imperial", clock: "12h", weekStart: "sunday" })).toEqual({
      saved: true,
      restartNeeded: false,
    });
    const saved = JSON.parse(readFileSync(vaultSettingsPath(vault), "utf-8")) as Record<string, unknown>;
    expect(saved).toMatchObject({ language: "Spanish", units: "imperial", clock: "12h", weekStart: "sunday" });
    expect(() => eva.settings.update({ clock: "13h" })).toThrow("clock");
    expect(() => eva.settings.update({ weekStart: "Sunday" })).toThrow("weekStart");
  });

  test("a save keeps a top-level key of the vault's file that this Eva does not know, such as a newer satellite's", () => {
    const file = vaultSettingsPath(vault);
    eva.settings.update({ language: "Spanish" });
    const before = JSON.parse(readFileSync(file, "utf-8")) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...before, aNewerSetting: "kept" }));
    eva.settings.update({ language: "Catalan" });
    const saved = JSON.parse(readFileSync(file, "utf-8")) as Record<string, unknown>;
    expect(saved).toMatchObject({ language: "Catalan", aNewerSetting: "kept" });
  });
});

describe("live settings, the vault fetch and updates", () => {
  test("the update frequency and the vault fetch apply at once and live in the vault", () => {
    expect(eva.settings.update({ updates: { frequency: "weekly" }, sync: { pullIntervalMinutes: 15 } })).toEqual({
      saved: true,
      restartNeeded: false,
    });
    expect(eva.settings.public().config.updates.frequency).toBe("weekly");
    expect(readFileSync(vaultSettingsPath(vault), "utf-8")).toContain('"frequency": "weekly"');
  });

  test("the trusted owners apply at once, and the overview adds Eva's own GitHub account", () => {
    expect(eva.trust.overview()).toEqual({ githubAccount: null, githubLoggedIn: false, owners: [], answers: [] });
    expect(eva.settings.update({ trust: { trustedRepositoryOwners: ["example-org"] } })).toEqual({
      saved: true,
      restartNeeded: false,
    });
    saveGitHubAccount(homePaths(home), { id: 1234, login: "example-user", name: null });
    expect(eva.trust.overview()).toMatchObject({ githubAccount: "example-user", owners: ["example-org"], answers: [] });
  });

  test("a saved trust answer shows without its token, and a removal makes Eva ask again", () => {
    mkdirSync(dirname(homePaths(home).trust), { recursive: true });
    writeFileSync(
      homePaths(home).trust,
      JSON.stringify({ "https://user:secret@github.com/stranger/app.git": "untrusted" }),
    );
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, timeZone: "UTC" },
      secrets: {},
      engines: [engine],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
    });
    try {
      expect(instance.trust.overview().answers).toEqual([
        { url: "https://github.com/stranger/app.git", decision: "untrusted" },
      ]);
      expect(instance.trust.forget("https://github.com/stranger/app.git").answers).toEqual([]);
      expect(readFileSync(homePaths(home).trust, "utf8")).not.toContain("stranger");
    } finally {
      instance.stop();
    }
  });

  test("the permissions overview names each engine, and gives it the vault and the engine folder, never a token", () => {
    const contexts: PermissionContext[] = [];
    const describing: EnginePort = {
      name: "pi",
      runTurn: (request) => engine.runTurn(request),
      describePermissions: (context) => {
        contexts.push(context);
        return { mode: null, chats: [], personRules: null };
      },
    };
    const instance = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: vault, timeZone: "UTC" },
      secrets: { claudeOauthToken: "sk-ant-oat-example" },
      engines: [engine, describing],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
    });
    try {
      // The fake Claude Code engine describes nothing, so only pi shows.
      expect(instance.settings.permissions()).toEqual([{ engine: "pi", mode: null, chats: [], personRules: null }]);
      expect(contexts[0]?.vaultFolder).toBe(vault);
      expect(contexts[0]?.outwardActionLevels).toEqual(defaultConfig.outwardActions);
      instance.settings.update({ outwardActions: { pushCode: "deny" } });
      instance.settings.permissions();
      expect(contexts[1]?.outwardActionLevels.pushCode).toBe("deny");
      expect(contexts[0]?.environment["CLAUDE_CONFIG_DIR"]).toBe(engineFolders(homePaths(home)).claude);
      expect(JSON.stringify(contexts)).not.toContain("sk-ant-oat-example");
    } finally {
      instance.stop();
    }
  });

  test("the background tick fetches the vault at the interval in the settings", async () => {
    const other = sandbox.clone("other");
    sandbox.write(other, "Notes/first.md", "first\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "first");
    sandbox.git(other, "push", "-q", "origin", "main");
    await eva.backgroundTick();
    expect(existsSync(join(vault, "Notes", "first.md"))).toBe(true);
    sandbox.write(other, "Notes/second.md", "second\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "second");
    sandbox.git(other, "push", "-q", "origin", "main");
    await eva.backgroundTick();
    expect(existsSync(join(vault, "Notes", "second.md"))).toBe(false);
    expect(await eva.vault.syncNow()).toMatchObject({ status: "ok" });
    expect(existsSync(join(vault, "Notes", "second.md"))).toBe(true);
  });

  test("with no fetch interval, only a turn or Sync now brings changes in", async () => {
    eva.settings.update({ sync: { pullIntervalMinutes: null } });
    const other = sandbox.clone("other");
    sandbox.write(other, "Notes/remote.md", "remote\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "remote");
    sandbox.git(other, "push", "-q", "origin", "main");
    await eva.backgroundTick();
    expect(existsSync(join(vault, "Notes", "remote.md"))).toBe(false);
  });

  test("without an update channel, Eva reports no updates", async () => {
    expect(eva.updates.status()).toBeNull();
    expect(eva.status().update).toBeNull();
    expect(await eva.updates.check()).toBeNull();
    expect(await eva.updates.updateNow()).toBeNull();
  });

  test("with an update channel, Update now installs and asks for a restart", async () => {
    const steps: string[] = [];
    const updating = new Eva({
      paths: homePaths(home),
      config: { ...defaultConfig, vaultPath: null },
      secrets: {},
      engines: [new FakeEngine()],
      runner: fakeGh(systemProcessRunner),
      processEnvironment: gitEnvironment,
      now: () => new Date(),
      basePrompt: "Base.",
      updateChannel: {
        kind: "source",
        check: () => Promise.resolve({ current: "aaa1111", latest: "bbb2222", available: true, releases: null }),
        apply: () => {
          steps.push("apply");
          return Promise.resolve({ current: "aaa1111", latest: "bbb2222", available: false, releases: null });
        },
      },
      restartForUpdate: () => steps.push("restart"),
    });
    expect(await updating.updates.check()).toMatchObject({ available: true, phase: "idle" });
    expect(await updating.vault.syncNow()).toMatchObject({ status: "skipped" });
    expect((await updating.updates.updateNow())?.phase).toBe("restarting");
    expect(steps).toEqual(["apply", "restart"]);
    updating.stop();
  });
});
