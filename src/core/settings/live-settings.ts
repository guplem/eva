/**
 * The settings and secrets of a running Eva: what the settings page reads and changes. A change
 * is saved at once. The update frequency, the vault fetch, the trusted owners and the format settings
 * apply at once, the rest at a restart.
 */
import { cleanGoogleClientId, cleanGoogleClientSecret, googleClientIdProblem } from "../google/google-client.ts";
import { existsSync } from "node:fs";
import type { EngineName } from "../../shared/engine-port.ts";
import { EvaError } from "../../shared/errors.ts";
import { readTextTolerant } from "../../shared/files.ts";
import type { Redactor } from "../../shared/redaction.ts";
import { loadSecrets, saveSecrets, type EvaConfig, type EvaSecrets, type HomePaths } from "./home.ts";
import { applySettingsChange, loadSettings, saveSettings } from "./settings.ts";

export interface PublicSettings {
  readonly config: EvaConfig;
  /** Whether each secret is set. The values never leave the core. */
  readonly secretsSet: Readonly<Record<PageSecretName | "localApiToken", boolean>>;
}

/** The secrets that the settings page may save. The local token stays with `eva setup`. */
export const pageSecretNames = [
  "githubToken",
  "telegramBotToken",
  "claudeOauthToken",
  "claudeProviderKey",
  "googleOauthClientId",
  "googleOauthClientSecret",
] as const;
export type PageSecretName = (typeof pageSecretNames)[number];

/** What the Setup section shows beside the settings. */
export interface SetupState {
  /** The vault's `origin`, without any credentials in it. */
  readonly vaultRemote: string | null;
  readonly telegram: { readonly paired: boolean; readonly pairingCode: string | null };
  /** The engines whose program Eva found at start. */
  readonly engines: readonly EngineName[];
}

export interface LiveSettingsOptions {
  readonly paths: HomePaths;
  readonly config: EvaConfig;
  readonly secrets: EvaSecrets;
  /** Learns each new secret, so its value never reaches a log or an error unredacted. */
  readonly redactor: Redactor;
  /** The vault's `origin` URL, or null. */
  readonly readVaultRemote: () => Promise<string | null>;
  readonly engines: readonly EngineName[];
}

/** Settings that apply at once; any other change waits for a restart. */
const liveSettingKeys: readonly string[] = [
  "updates",
  "sync.pullIntervalMinutes",
  "widgets.checkIntervalMinutes",
  // The runner of Eva's work reads it at each tick.
  "evaWork.intervalMinutes",
  "trust.trustedRepositoryOwners",
  // The next tool call reads the levels.
  "outwardActions",
  // The next permission or question reads them.
  "answerTimeouts",
  // The web app reads them at each open of an empty chat.
  "chatSuggestions",
  // The web app reads them at each open of a chat.
  "readAloud",
  // The next chat name reads them.
  "chatNames",
  // A new chat reads them at its first turn, and the web app with the status.
  "language",
  "units",
  "clock",
  "weekStart",
  // Every reader reads the vault file at each call.
  "lifePlaces",
  // The setup progress reads the files at each request.
  "telegram.setupDismissed",
  // The bot reads it at each answer.
  "telegram.classicMessages",
  // The next voice note reads it.
  "voice.modelPath",
  // Each new chat reads them (#1261).
  "engines.defaultModel",
  "engines.defaultEffort",
  "engines.projectDefaultModel",
  "engines.projectDefaultEffort",
];

export class LiveSettings {
  private readonly options: LiveSettingsOptions;
  private settings: EvaConfig;
  /** The saved secrets. A new value reaches the checks at once, and the rest at a restart. */
  private savedSecrets: EvaSecrets;

  constructor(options: LiveSettingsOptions) {
    this.options = options;
    this.settings = options.config;
    this.savedSecrets = options.secrets;
  }

  /** The settings as changed while Eva runs. */
  get config(): EvaConfig {
    return this.settings;
  }

  get secrets(): EvaSecrets {
    return this.savedSecrets;
  }

  publicSettings(): PublicSettings {
    const secrets = this.savedSecrets;
    return {
      config: this.settings,
      secretsSet: {
        telegramBotToken: secrets.telegramBotToken !== undefined,
        claudeOauthToken: secrets.claudeOauthToken !== undefined,
        claudeProviderKey: secrets.claudeProviderKey !== undefined,
        githubToken: secrets.githubToken !== undefined,
        localApiToken: secrets.localApiToken !== undefined,
        googleOauthClientId: secrets.googleOauthClientId !== undefined,
        googleOauthClientSecret: secrets.googleOauthClientSecret !== undefined,
      },
    };
  }

  /**
   * Checks and saves a settings change: the person's part in the vault, the machine's part in
   * `config.json`.
   */
  update(patch: Readonly<Record<string, unknown>>): { saved: true; restartNeeded: boolean } {
    const keys = changedKeys(patch, "");
    // The command runs with Eva's rights, so a web request never sets it (#1144).
    // The top keys too: an empty object gives no changed key.
    const named = [...keys, ...Object.keys(patch)];
    if (named.some((key) => ownerOnlySettingKeys.some((owner) => key === owner || key.startsWith(`${owner}.`))))
      throw new EvaError("config_invalid", "Only the instance owner sets taskApp, in the config.json of the instance.");
    // From the file: a fallback to memory would write back a command that the owner removed.
    const changed = { ...applySettingsChange(this.savedSettings(), patch), taskApp: this.savedTaskAppOrNone() };
    saveSettings(this.options.paths, changed);
    this.settings = changed;
    const restartNeeded = keys.some(
      (key) => !liveSettingKeys.some((live) => key === live || key.startsWith(`${live}.`)),
    );
    return { saved: true, restartNeeded };
  }

  async setupState(): Promise<SetupState> {
    const remote = await this.options.readVaultRemote();
    const pairedChat = this.savedSettings().telegram.allowedChatId;
    // Only a running bot reads the code, and it runs only with a token; an old file stays after a removal.
    const code =
      this.savedSecrets.telegramBotToken === undefined
        ? ""
        : (readTextTolerant(this.options.paths.telegramPairingCode)?.trim() ?? "");
    return {
      vaultRemote: remote === null ? null : this.options.redactor.redact(remote.replace(/\/\/[^/@]*@/, "//")),
      telegram: { paired: pairedChat !== null, pairingCode: pairedChat === null && code !== "" ? code : null },
      engines: this.options.engines,
    };
  }

  /**
   * Saves one secret that the settings page may change, or removes it with null. The value never
   * comes back. The git, engine and Telegram processes read the secrets at start, so a restart follows.
   */
  saveSecret(name: PageSecretName, value: string | null): { saved: true; restartNeeded: true } {
    const trimmed = value === null ? null : cleanedSecret(name, value);
    if (trimmed === "") throw new EvaError("config_invalid", "A secret cannot be empty. Remove it instead.");
    const problem = name === "googleOauthClientId" && trimmed !== null ? googleClientIdProblem(trimmed) : null;
    if (problem !== null) throw new EvaError("config_invalid", problem);
    // Before anything else, so the value never reaches a log or an error unredacted.
    if (trimmed !== null) this.options.redactor.addSecret(trimmed);
    // From the file, so a secret that `eva setup` saved meanwhile stays.
    const secrets: EvaSecrets = { ...loadSecrets(this.options.paths) };
    if (trimmed === null) Reflect.deleteProperty(secrets, name);
    else secrets[name] = trimmed;
    saveSecrets(this.options.paths, secrets);
    this.savedSecrets = secrets;
    return { saved: true, restartNeeded: true };
  }

  /** The settings and secrets as saved now, also by `eva setup` in another process. */
  saved(): { readonly config: EvaConfig; readonly secrets: EvaSecrets } {
    return { config: this.savedSettings(), secrets: loadSecrets(this.options.paths) };
  }

  /**
   * The task app command as `config.json` holds it now (#1144). The vault never holds it, so a
   * broken vault file, or a broken `secrets.json`, does not keep the owner's change from applying.
   * Throws `config_invalid` for an invalid `config.json`: the command in memory could be one that
   * the owner removed, so it never runs instead.
   */
  savedTaskApp(): EvaConfig["taskApp"] {
    return loadSettings(this.options.paths).config.taskApp;
  }

  /**
   * The settings as saved now. The Telegram bot saves a new pairing to `config.json` while Eva
   * runs, so a change built on memory would undo it. A missing or bad file falls back to memory:
   * with a broken vault file, the loaded copy holds defaults, and a save would sync them everywhere.
   */
  private savedTaskAppOrNone(): EvaConfig["taskApp"] {
    try {
      return this.savedTaskApp();
    } catch {
      return { command: null };
    }
  }

  private savedSettings(): EvaConfig {
    if (!existsSync(this.options.paths.config)) return this.settings;
    try {
      const loaded = loadSettings(this.options.paths);
      return loaded.problem === null ? loaded.config : this.settings;
    } catch {
      return this.settings;
    }
  }
}

/** The settings that only the instance owner sets, in the home's `config.json`. */
const ownerOnlySettingKeys: readonly string[] = ["taskApp"];

/** The dotted keys that a settings change touches, such as `updates.frequency`. */
function changedKeys(change: unknown, prefix: string): string[] {
  if (change === null || typeof change !== "object" || Array.isArray(change)) return [prefix];
  return Object.entries(change).flatMap(([key, value]) => changedKeys(value, prefix === "" ? key : `${prefix}.${key}`));
}

/** A pasted secret without what a copy adds around it. A Google client id can come as a link (#323). */
function cleanedSecret(name: PageSecretName, value: string): string {
  if (name === "googleOauthClientId") return cleanGoogleClientId(value);
  if (name === "googleOauthClientSecret") return cleanGoogleClientSecret(value);
  return value.trim();
}
