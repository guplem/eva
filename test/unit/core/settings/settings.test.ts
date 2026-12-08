import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  defaultConfig,
  homePaths,
  loadConfig,
  saveConfig,
  type HomePaths,
} from "../../../../src/core/settings/home.ts";
import {
  applySettingsChange,
  changeSettings,
  describeSettings,
  isSettingKey,
  isSharedSettingKey,
  loadSettings,
  saveSettings,
  settingChange,
  vaultSettingsPath,
  withVaultSettings,
} from "../../../../src/core/settings/settings.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { defaultChatNameSettings } from "../../../../src/shared/chat-names.ts";

let root: string;
let paths: HomePaths;
let vault: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-settings-"));
  paths = homePaths(join(root, "home"));
  vault = join(root, "vault");
  mkdirSync(vault);
  recordTheMove();
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
}

/** Records the move of #662 in the vault, as the hub does at start. Most tests use a moved vault. */
function recordTheMove(): void {
  mkdirSync(join(vault, ".eva", "settings"), { recursive: true });
  writeFileSync(
    join(vault, ".eva", "migrations.json"),
    JSON.stringify({ applied: [{ id: "2026-10-30-settings-folder", at: "", version: "1.40.0" }] }),
  );
}

describe("where each setting lives", () => {
  test("without a vault, every setting stays in config.json", () => {
    saveSettings(paths, { ...defaultConfig, timeZone: "Europe/Madrid" });
    expect(loadConfig(paths).timeZone).toBe("Europe/Madrid");
    expect(loadSettings(paths)).toEqual({ config: { ...defaultConfig, timeZone: "Europe/Madrid" }, problem: null });
  });

  test("with a vault, the person's settings go to the vault and the machine's stay home", () => {
    const config = {
      ...defaultConfig,
      vaultPath: vault,
      port: 7421,
      timeZone: "Europe/Madrid",
      updates: { frequency: "weekly" as const, install: "minor" as const },
    };
    saveSettings(paths, config);
    const machine = readJson(paths.config);
    const shared = readJson(vaultSettingsPath(vault));
    expect(machine).toMatchObject({ vaultPath: vault, port: 7421 });
    expect(machine).not.toHaveProperty("timeZone");
    expect(machine).not.toHaveProperty("updates");
    expect(shared).toMatchObject({ timeZone: "Europe/Madrid", updates: { frequency: "weekly" } });
    expect(shared).not.toHaveProperty("port");
    expect(shared).not.toHaveProperty("vaultPath");
    expect(loadSettings(paths).config).toEqual(config);
  });

  test("the update policy lives in the vault, and an older vault file without it gets minor", () => {
    expect(defaultConfig.updates.install).toBe("minor");
    saveSettings(paths, { ...defaultConfig, vaultPath: vault, updates: { frequency: "daily", install: "patch" } });
    expect(readJson(vaultSettingsPath(vault))).toMatchObject({ updates: { install: "patch" } });
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ updates: { frequency: "weekly" } }));
    expect(loadSettings(paths).config.updates).toEqual({ frequency: "weekly", install: "minor" });
  });

  test("the vault wins over config.json, and a machine key in the vault file is ignored", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault, timeZone: "UTC", port: 7421 });
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ timeZone: "Asia/Tokyo", port: 9999 }));
    expect(loadSettings(paths)).toMatchObject({ config: { timeZone: "Asia/Tokyo", port: 7421 }, problem: null });
  });

  test("a broken vault file never stops Eva: the config stays, and the problem is named (lesson 54)", () => {
    const config = { ...defaultConfig, vaultPath: vault, timeZone: "UTC" };
    writeFileSync(vaultSettingsPath(vault), "{ not json");
    expect(withVaultSettings(config).config).toEqual(config);
    expect(withVaultSettings(config).problem).toContain("not valid JSON");
    writeFileSync(vaultSettingsPath(vault), "[1]");
    expect(withVaultSettings(config).problem).toContain("JSON object");
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ updates: { frequency: "sometimes" } }));
    expect(withVaultSettings(config).config).toEqual(config);
    expect(withVaultSettings(config).problem).toContain("updates.frequency");
  });

  test("a broken config.json is an error, as before", () => {
    mkdirSync(paths.root);
    writeFileSync(paths.config, "{ not json");
    let caught: unknown = null;
    try {
      loadSettings(paths);
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "config_invalid")).toBe(true);
  });
});

describe("changeSettings", () => {
  test("a change merges key by key and saves to the right file", () => {
    saveSettings(paths, { ...defaultConfig, vaultPath: vault });
    const changed = changeSettings(paths, { sync: { pullIntervalMinutes: null } });
    expect(changed.sync).toEqual({ enabled: true, sweepSeconds: 60, pullIntervalMinutes: null });
    expect(readJson(vaultSettingsPath(vault))).toMatchObject({ sync: { pullIntervalMinutes: null } });
    expect(loadSettings(paths).config.sync.pullIntervalMinutes).toBeNull();
  });

  test("a bad value is refused and nothing is saved", () => {
    expect(() => changeSettings(paths, { updates: { frequency: "sometimes" } })).toThrow("updates.frequency");
    expect(existsSync(paths.config)).toBe(false);
  });
});

describe("security settings stay on the machine", () => {
  const vaultSecurity = {
    remoteAccess: { allowedTailscaleIdentities: ["intruder@example.com"] },
    trust: { trustedRepositoryOwners: ["intruder"] },
    google: { email: "owner@example.com", access: { calendar: "full" }, services: ["gmail"] },
  };

  function writeVaultSettings(value: unknown): void {
    mkdirSync(join(vault, ".eva"), { recursive: true });
    writeFileSync(vaultSettingsPath(vault), JSON.stringify(value));
  }

  test("the vault's values for the security keys are ignored; the Google account still comes from the vault", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    writeVaultSettings(vaultSecurity);
    const config = loadSettings(paths).config;
    expect(config.remoteAccess.allowedTailscaleIdentities).toEqual([]);
    expect(config.trust.trustedRepositoryOwners).toEqual([]);
    expect(config.google).toEqual({ ...defaultConfig.google, email: "owner@example.com" });
  });

  test("a save keeps the security keys in config.json and out of the vault", () => {
    saveSettings(paths, {
      ...defaultConfig,
      vaultPath: vault,
      trust: { trustedRepositoryOwners: ["example-owner"] },
      google: {
        email: "owner@example.com",
        access: { ...defaultConfig.google.access, calendar: "full" },
        services: ["calendar"],
      },
    });
    expect(readJson(paths.config)).toMatchObject({
      trust: { trustedRepositoryOwners: ["example-owner"] },
      google: { access: { calendar: "full" }, services: ["calendar"] },
      remoteAccess: { allowedTailscaleIdentities: [] },
    });
    const shared = readJson(vaultSettingsPath(vault));
    expect(shared).not.toHaveProperty("trust");
    expect(shared).not.toHaveProperty("remoteAccess");
    expect(shared).toMatchObject({ google: { email: "owner@example.com" } });
    expect(shared["google"]).toEqual({ email: "owner@example.com" });
    expect(isSharedSettingKey("trust.trustedRepositoryOwners")).toBe(false);
    expect(isSharedSettingKey("google.access.calendar")).toBe(false);
    expect(isSharedSettingKey("google.email")).toBe(true);
  });
});

describe("the model and the effort of new Project chats (#1261)", () => {
  test("the vault holds them, and a new instance gives them Smart and Medium", () => {
    expect(defaultConfig.engines).toMatchObject({ projectDefaultModel: "opus", projectDefaultEffort: "medium" });
    expect(isSharedSettingKey("engines.projectDefaultModel")).toBe(true);
    expect(isSharedSettingKey("engines.projectDefaultEffort")).toBe(true);
  });

  test("a vault from before them gives Project chats the old default, and a save writes it", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    writeFileSync(
      vaultSettingsPath(vault),
      JSON.stringify({ engines: { defaultModel: "sonnet", defaultEffort: "high" } }),
    );
    const config = loadSettings(paths).config;
    expect(config.engines).toMatchObject({ projectDefaultModel: "sonnet", projectDefaultEffort: "high" });
    saveSettings(paths, applySettingsChange(config, { engines: { defaultModel: "haiku" } }));
    expect(readJson(vaultSettingsPath(vault))).toMatchObject({
      engines: { defaultModel: "haiku", projectDefaultModel: "sonnet", projectDefaultEffort: "high" },
    });
    expect(loadSettings(paths).config.engines).toMatchObject({ defaultModel: "haiku", projectDefaultModel: "sonnet" });
  });

  test("an old vault's Claude Code model also fills the Project default", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ engines: { claudeCode: { defaultModel: "sonnet" } } }));
    expect(loadSettings(paths).config.engines).toMatchObject({ defaultModel: "sonnet", projectDefaultModel: "sonnet" });
  });
});

describe("the model and the effort of new chats (#550)", () => {
  test("a new instance gives new chats Smart and Medium, and the vault holds both", () => {
    expect(defaultConfig.engines).toMatchObject({ defaultModel: "opus", defaultEffort: "medium" });
    expect(isSharedSettingKey("engines.defaultModel")).toBe(true);
    expect(isSharedSettingKey("engines.defaultEffort")).toBe(true);
  });

  test("an old vault's Claude Code model applies to new chats, and its Default reads as Smart", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    const old = (model: string): string => JSON.stringify({ engines: { claudeCode: { defaultModel: model } } });
    writeFileSync(vaultSettingsPath(vault), old("sonnet"));
    expect(loadSettings(paths).config.engines.defaultModel).toBe("sonnet");
    writeFileSync(vaultSettingsPath(vault), old("default"));
    expect(loadSettings(paths).config.engines.defaultModel).toBe("opus");
  });

  test("the old single pi model fills each tier that names no model, and a save writes the new form", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    const models = { default: "openai/gpt-5-mini", opus: "openai/gpt-5", sonnet: null };
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ engines: { pi: { models } } }));
    const config = loadSettings(paths).config;
    expect(config.engines.pi.models).toEqual({
      opus: "openai/gpt-5",
      sonnet: "openai/gpt-5-mini",
      haiku: "openai/gpt-5-mini",
    });
    saveSettings(paths, config);
    expect(readJson(vaultSettingsPath(vault))).toMatchObject({
      engines: { defaultModel: "opus", defaultEffort: "medium", pi: { models: { haiku: "openai/gpt-5-mini" } } },
    });
    // Every hub knows the tiers now, so a save writes no old single pi model (#685).
    expect(JSON.stringify(readJson(vaultSettingsPath(vault)))).not.toContain('"default":"openai');
    expect(loadSettings(paths).config.engines.pi.models).toEqual(config.engines.pi.models);
  });

  test("a pi tier with no model writes no old pi entry, so the tier keeps pi's own default", () => {
    const models = { opus: "openai/gpt-5", sonnet: null, haiku: null };
    const engines = { ...defaultConfig.engines, pi: { executable: null, models } };
    saveSettings(paths, { ...defaultConfig, vaultPath: vault, engines });
    expect(JSON.stringify(readJson(vaultSettingsPath(vault)))).not.toContain('"default":"openai');
    expect(loadSettings(paths).config.engines.pi.models).toEqual(models);
  });

  test("a save writes only the new model key (#685)", () => {
    saveSettings(paths, {
      ...defaultConfig,
      vaultPath: vault,
      engines: { ...defaultConfig.engines, defaultModel: "sonnet" },
    });
    expect(readJson(vaultSettingsPath(vault))).toMatchObject({ engines: { defaultModel: "sonnet" } });
    expect(JSON.stringify(readJson(vaultSettingsPath(vault)))).not.toContain("claudeCode");
    expect(loadSettings(paths).config.engines.defaultModel).toBe("sonnet");
  });

  test("eva settings set still takes the old Claude Code key, and its Default means Smart", () => {
    expect(isSharedSettingKey("engines.claudeCode.defaultModel")).toBe(true);
    expect(settingChange("engines.claudeCode.defaultModel", "haiku")).toEqual({
      engines: { claudeCode: { defaultModel: "haiku" } },
    });
    changeSettings(paths, settingChange("engines.claudeCode.defaultModel", "haiku"));
    expect(loadSettings(paths).config.engines.defaultModel).toBe("haiku");
    changeSettings(paths, settingChange("engines.claudeCode.defaultModel", "default"));
    expect(loadSettings(paths).config.engines.defaultModel).toBe("opus");
  });
});
describe("settings by command", () => {
  test("a dotted key names a setting, and the vault's keys are known", () => {
    expect(isSettingKey("updates.frequency")).toBe(true);
    expect(isSettingKey("engines.pi.models.opus")).toBe(true);
    expect(isSettingKey("updates.never")).toBe(false);
    expect(isSettingKey("port.number")).toBe(false);
    expect(isSharedSettingKey("updates.frequency")).toBe(true);
    expect(isSharedSettingKey("engines.claudeCode.executable")).toBe(false);
    // A security setting: an agent edits the vault.
    expect(isSharedSettingKey("engines.claudeCode.permissionMode")).toBe(false);
  });

  test("a value is JSON when it parses, and text otherwise", () => {
    expect(settingChange("updates.frequency", "weekly")).toEqual({ updates: { frequency: "weekly" } });
    expect(settingChange("port", "7500")).toEqual({ port: 7500 });
    expect(settingChange("sync.pullIntervalMinutes", "null")).toEqual({ sync: { pullIntervalMinutes: null } });
    expect(settingChange("projectRoots", '["/a"]')).toEqual({ projectRoots: ["/a"] });
    expect(() => settingChange("nope", "1")).toThrow("nope is not a setting");
  });

  test("a save keeps google.readOnly until its migration runs, so the old access is not lost", () => {
    // `eva setup` after an update saves settings before the next start runs the migrations.
    mkdirSync(paths.root, { recursive: true });
    writeFileSync(paths.config, JSON.stringify({ google: { readOnly: false } }));
    changeSettings(paths, { port: 7500 });
    expect(readJson(paths.config)).toMatchObject({ port: 7500, google: { readOnly: false } });
    expect(isSettingKey("google.readOnly")).toBe(false);
  });

  test("the list marks the settings that the vault holds", () => {
    const lines = describeSettings(defaultConfig);
    expect(lines).toContain('updates.frequency = "daily"  (vault)');
    expect(lines).toContain("port = 7420");
    expect(lines).toContain("projectRoots = []");
  });
});

describe("a vault that a newer Eva migrated (#119)", () => {
  function writeNewerRecord(): void {
    mkdirSync(join(vault, ".eva"), { recursive: true });
    writeFileSync(
      join(vault, ".eva", "migrations.json"),
      JSON.stringify({ applied: [{ id: "2099-01-01-from-the-future", at: "", version: "9.0.0" }] }),
    );
  }

  test("a change to a machine setting still saves, and the vault file stays as it is", () => {
    saveSettings(paths, { ...defaultConfig, vaultPath: vault, timeZone: "Europe/Madrid" });
    writeNewerRecord();
    const vaultBefore = readFileSync(vaultSettingsPath(vault), "utf-8");
    changeSettings(paths, { port: 7421 });
    expect(readJson(paths.config)).toMatchObject({ port: 7421 });
    expect(readFileSync(vaultSettingsPath(vault), "utf-8")).toBe(vaultBefore);
  });

  test("eva setup can still join the vault: it saves the vault's own values, so the vault needs no change", () => {
    writeNewerRecord();
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ timeZone: "Asia/Tokyo" }));
    saveConfig(paths, defaultConfig);
    const joined = withVaultSettings({ ...defaultConfig, vaultPath: vault }).config;
    saveSettings(paths, joined);
    expect(loadSettings(paths).config).toMatchObject({ vaultPath: vault, timeZone: "Asia/Tokyo" });
    expect(readJson(vaultSettingsPath(vault))).toEqual({ timeZone: "Asia/Tokyo" });
  });

  test("a change to a vault setting is refused with vault_ahead, and nothing is saved", () => {
    saveSettings(paths, { ...defaultConfig, vaultPath: vault, timeZone: "Europe/Madrid" });
    writeNewerRecord();
    const machineBefore = readFileSync(paths.config, "utf-8");
    const vaultBefore = readFileSync(vaultSettingsPath(vault), "utf-8");
    let caught: unknown = null;
    try {
      changeSettings(paths, { timeZone: "Asia/Tokyo", port: 7421 });
    } catch (error) {
      caught = error;
    }
    expect(isEvaError(caught, "vault_ahead")).toBe(true);
    expect(readFileSync(paths.config, "utf-8")).toBe(machineBefore);
    expect(readFileSync(vaultSettingsPath(vault), "utf-8")).toBe(vaultBefore);
  });
});

describe("the settings folder of the vault (#662, #685)", () => {
  const oldFile = (): string => join(vault, ".eva", "settings.json");
  const forgetTheMove = (): void => rmSync(join(vault, ".eva", "migrations.json"));

  test("the settings file lives in .eva/settings/", () => {
    expect(vaultSettingsPath(vault)).toBe(join(vault, ".eva", "settings", "settings.json"));
  });

  test("after the move, Eva reads only the new file", () => {
    writeFileSync(oldFile(), JSON.stringify({ timeZone: "Asia/Tokyo" }));
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ timeZone: "Europe/Madrid" }));
    expect(withVaultSettings({ ...defaultConfig, vaultPath: vault }).config.timeZone).toBe("Europe/Madrid");
  });

  test("after the move, a deleted new file does not bring back the old values, and names no problem", () => {
    writeFileSync(oldFile(), JSON.stringify({ timeZone: "Asia/Tokyo" }));
    expect(withVaultSettings({ ...defaultConfig, vaultPath: vault })).toEqual({
      config: { ...defaultConfig, vaultPath: vault },
      problem: null,
    });
  });

  test("after the move, a save writes only the new file, and keeps the keys that this Eva does not know", () => {
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ fromTheFuture: true }));
    saveSettings(paths, { ...defaultConfig, vaultPath: vault, timeZone: "Europe/Madrid" });
    expect(readJson(vaultSettingsPath(vault))).toMatchObject({ timeZone: "Europe/Madrid", fromTheFuture: true });
    expect(existsSync(oldFile())).toBe(false);
  });

  test("before the move, Eva reads the old file, which holds the person's values", () => {
    forgetTheMove();
    writeFileSync(oldFile(), JSON.stringify({ timeZone: "Asia/Tokyo" }));
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ timeZone: "Europe/Madrid" }));
    expect(withVaultSettings({ ...defaultConfig, vaultPath: vault }).config.timeZone).toBe("Asia/Tokyo");
  });

  test("before the move, a save writes both places and keeps every old value, so the move loses nothing", () => {
    // Such as a new satellite, or eva setup, on a vault whose hub has not moved the files yet.
    forgetTheMove();
    writeFileSync(oldFile(), JSON.stringify({ voice: { language: "es" } }));
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    changeSettings(paths, { timeZone: "Asia/Tokyo" });
    expect(readJson(oldFile())).toMatchObject({ timeZone: "Asia/Tokyo", voice: { language: "es" } });
    expect(readJson(vaultSettingsPath(vault))).toMatchObject({ timeZone: "Asia/Tokyo", voice: { language: "es" } });
  });

  test("before the move, a save writes the old place even when it is missing", () => {
    // The hub's first start can still write the old file from its config.json, and the move copies it.
    forgetTheMove();
    saveSettings(paths, { ...defaultConfig, vaultPath: vault, timeZone: "Europe/Madrid" });
    expect(readJson(oldFile())).toMatchObject({ timeZone: "Europe/Madrid" });
    expect(readJson(vaultSettingsPath(vault))).toMatchObject({ timeZone: "Europe/Madrid" });
  });

  test("before the move, a broken old file is a problem, and a save repairs it", () => {
    forgetTheMove();
    writeFileSync(oldFile(), "{ not json");
    expect(withVaultSettings({ ...defaultConfig, vaultPath: vault }).problem).toBe(`${oldFile()} is not valid JSON.`);
    saveSettings(paths, { ...defaultConfig, vaultPath: vault, timeZone: "Europe/Madrid" });
    expect(readJson(oldFile())).toMatchObject({ timeZone: "Europe/Madrid" });
    expect(withVaultSettings({ ...defaultConfig, vaultPath: vault }).problem).toBeNull();
  });
});

describe("the level of each outward action (#914)", () => {
  test("a new instance asks for every category, and the vault holds the levels", () => {
    expect(Object.values(defaultConfig.outwardActions)).toEqual(Array.from({ length: 7 }, () => "ask"));
    expect(isSharedSettingKey("outwardActions")).toBe(true);
    expect(isSharedSettingKey("outwardActions.pushCode")).toBe(true);
  });

  test("a vault level applies, and a category that the file leaves out stays on ask", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    writeFileSync(
      vaultSettingsPath(vault),
      JSON.stringify({ outwardActions: { pushCode: "allow", sendData: "deny" } }),
    );
    const levels = loadSettings(paths).config.outwardActions;
    expect(levels).toMatchObject({ pushCode: "allow", sendData: "deny", github: "ask", changeSchedules: "ask" });
  });

  test("a value that is no level makes the file invalid, so nothing loosens by accident", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ outwardActions: { pushCode: "never" } }));
    expect(loadSettings(paths).problem).not.toBeNull();
    expect(loadSettings(paths).config.outwardActions.pushCode).toBe("ask");
  });
});

describe("the message suggestions of an empty chat (#1231)", () => {
  test("the vault holds them, and null means the defaults of the web app", () => {
    expect(defaultConfig.chatSuggestions).toBeNull();
    expect(isSharedSettingKey("chatSuggestions")).toBe(true);
  });

  test("a saved list applies with its texts trimmed", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ chatSuggestions: ["  Plan my day ", "What is next?"] }));
    expect(loadSettings(paths).config.chatSuggestions).toEqual(["Plan my day", "What is next?"]);
  });

  test("a bad list keeps the other vault settings, and Eva reads what she can of it (#1182)", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    const write = (list: unknown): void =>
      writeFileSync(vaultSettingsPath(vault), JSON.stringify({ language: "Spanish", chatSuggestions: list }));
    write(["Plan my day", " ", 3, "x".repeat(501), "a", "b", "c", "d", "e"]);
    const loaded = loadSettings(paths);
    expect(loaded.problem).toBeNull();
    expect(loaded.config.language).toBe("Spanish");
    expect(loaded.config.chatSuggestions).toEqual(["Plan my day", "a", "b", "c", "d"]);
    write("Plan my day");
    expect(loadSettings(paths).config.chatSuggestions).toBeNull();
    expect(loadSettings(paths).config.language).toBe("Spanish");
  });

  test("a change refuses an empty text or more than 5 texts", () => {
    expect(() => changeSettings(paths, { chatSuggestions: ["Plan my day", " "] })).toThrow();
    expect(() => changeSettings(paths, { chatSuggestions: ["a", "b", "c", "d", "e", "f"] })).toThrow();
  });

  test("a save writes the list to the vault", () => {
    const config = { ...defaultConfig, vaultPath: vault, chatSuggestions: ["Plan my day"] };
    saveSettings(paths, config);
    expect(readJson(vaultSettingsPath(vault))["chatSuggestions"]).toEqual(["Plan my day"]);
  });
});

describe("the read aloud settings (#1252)", () => {
  test("the vault holds them: speed 1.25, the last message, a reading by itself after a voice note, and the browser's languages, with pre-computed audio", () => {
    expect(defaultConfig.readAloud).toEqual({
      speed: 1.25,
      scope: "last",
      autoRead: "voiceNote",
      languages: [],
      engine: "local",
    });
    expect(isSharedSettingKey("readAloud.speed")).toBe(true);
  });

  test("a save writes them to the vault, and a load reads them back", () => {
    const readAloud = {
      speed: 1.5,
      scope: "turn" as const,
      autoRead: "voiceNote" as const,
      languages: ["es", "en"],
      engine: "local" as const,
    };
    saveSettings(paths, { ...defaultConfig, vaultPath: vault, readAloud });
    expect(readJson(vaultSettingsPath(vault))["readAloud"]).toEqual(readAloud);
    expect(loadSettings(paths).config.readAloud).toEqual(readAloud);
  });

  test("a bad value keeps the other vault settings, and Eva reads what she can of it", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    writeFileSync(
      vaultSettingsPath(vault),
      JSON.stringify({ language: "Spanish", readAloud: { speed: 9, scope: "all", languages: ["es", 3, ""] } }),
    );
    const loaded = loadSettings(paths);
    expect(loaded.problem).toBeNull();
    expect(loaded.config.language).toBe("Spanish");
    expect(loaded.config.readAloud).toEqual({
      speed: 1.25,
      scope: "last",
      autoRead: "voiceNote",
      languages: ["es"],
      engine: "local",
    });
  });

  test("a save keeps a read aloud key that a newer Eva wrote", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ readAloud: { speed: 1.5, pitch: 2 } }));
    saveSettings(paths, loadSettings(paths).config);
    expect(readJson(vaultSettingsPath(vault))["readAloud"]).toMatchObject({ speed: 1.5, pitch: 2 });
  });

  test("a change refuses a speed out of range", () => {
    expect(() => changeSettings(paths, { readAloud: { speed: 5 } })).toThrow();
  });
});

describe("the chat name settings (#1288)", () => {
  test("the vault holds them, and a vault that chose nothing has no choice yet", () => {
    expect(defaultConfig.chatNames).toEqual({ ...defaultChatNameSettings });
    expect(defaultConfig.chatNames.enabled).toBeNull();
    expect(isSharedSettingKey("chatNames.everyTurns")).toBe(true);
  });

  test("a save writes them to the vault, and a load reads them back", () => {
    const chatNames = { ...defaultChatNameSettings, enabled: true, model: "sonnet" as const, everyTurns: 5 };
    saveSettings(paths, { ...defaultConfig, vaultPath: vault, chatNames });
    expect(readJson(vaultSettingsPath(vault))["chatNames"]).toEqual(chatNames);
    expect(loadSettings(paths).config.chatNames).toEqual(chatNames);
  });

  test("a bad value keeps the other vault settings, and Eva reads what she can of it", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    writeFileSync(
      vaultSettingsPath(vault),
      JSON.stringify({ language: "Spanish", chatNames: { everyTurns: -3, lastTurns: 4, model: "gpt" } }),
    );
    const loaded = loadSettings(paths);
    expect(loaded.problem).toBeNull();
    expect(loaded.config.language).toBe("Spanish");
    expect(loaded.config.chatNames).toEqual({ ...defaultChatNameSettings, lastTurns: 4 });
  });

  test("a change refuses a share over 100%", () => {
    expect(() => changeSettings(paths, { chatNames: { samplePercent: 150 } })).toThrow();
  });
});

describe("the time to answer a permission or a question (#938)", () => {
  test("a permission waits 10 minutes, a question has no limit, and the vault holds both", () => {
    expect(defaultConfig.answerTimeouts).toEqual({ permissionMinutes: 10, questionMinutes: null });
    expect(isSharedSettingKey("answerTimeouts")).toBe(true);
    expect(isSharedSettingKey("answerTimeouts.questionMinutes")).toBe(true);
  });

  test("a vault limit applies, and the limit that the file leaves out keeps its default", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ answerTimeouts: { questionMinutes: 30 } }));
    expect(loadSettings(paths).config.answerTimeouts).toEqual({ permissionMinutes: 10, questionMinutes: 30 });
  });

  test("a limit of no whole minutes makes the file invalid", () => {
    saveConfig(paths, { ...defaultConfig, vaultPath: vault });
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ answerTimeouts: { permissionMinutes: 0 } }));
    expect(loadSettings(paths).problem).not.toBeNull();
    // A turn never runs longer than 12 hours, so a longer wait could never happen.
    writeFileSync(vaultSettingsPath(vault), JSON.stringify({ answerTimeouts: { questionMinutes: 721 } }));
    expect(loadSettings(paths).problem).not.toBeNull();
  });
});
