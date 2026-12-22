import type { EngineName, EnginePort } from "../../shared/engine-port.ts";
import type { EnginePermissions } from "../../shared/permissions.ts";
import type { DisplayFormat, Units } from "../../shared/time-format.ts";
import { engineToolEnvironment, type InstanceFacts } from "../instance/child-environments.ts";
import { formatSettingsOf } from "../modes/format-block.ts";
import type { LiveSettings, PageSecretName, PublicSettings } from "./live-settings.ts";

/** The effective formats, so the Settings page shows a value that is still only in About me. */
export interface StatusFormat extends DisplayFormat {
  readonly units: Units | null;
  readonly language: string | null;
}

/** Each engine's permissions, with its name. */
export type PermissionsOverview = readonly (EnginePermissions & { readonly engine: EngineName })[];

export interface EvaSettingsOptions {
  readonly live: LiveSettings;
  readonly vaultPath: string | null;
  readonly engines: readonly EnginePort[];
  readonly facts: InstanceFacts;
  /** Runs after a save or a removal of the GitHub token, and the save waits for it. `before` is the token before it. */
  readonly githubTokenSaved: (before: string | undefined) => Promise<void>;
  /** Runs after a save of the places of the Life kinds and of About me. */
  readonly lifePlacesSaved: () => void;
}

/** The settings and secrets as the front ends read and change them, and what must follow a change. */
export class EvaSettings {
  private readonly options: EvaSettingsOptions;
  /** Each listener runs at a save of the Telegram bot token, and the save waits for it. */
  private readonly telegramTokenListeners: Set<() => Promise<void>>;

  constructor(options: EvaSettingsOptions) {
    this.options = options;
    this.telegramTokenListeners = new Set();
  }

  /** The settings, and whether each secret is set. The values never leave the core. */
  public(): PublicSettings {
    return this.options.live.publicSettings();
  }

  /** Checks and saves a settings change; see `LiveSettings.update`. */
  update(patch: Readonly<Record<string, unknown>>): { saved: true; restartNeeded: boolean } {
    const saved = this.options.live.update(patch);
    // Another location for a place can complete the vault (#1182, #1183).
    if ("lifePlaces" in patch) this.options.lifePlacesSaved();
    return saved;
  }

  /**
   * Saves or removes one secret of the settings page; see `LiveSettings.saveSecret`. A GitHub token
   * also waits for its account, so a restart right after the save still has the commit identity.
   * It also logs the agents' gh in or out: one login serves Eva and her agents (#244).
   * The Telegram bot follows its token at once, so that save needs no restart.
   */
  async saveSecret(name: PageSecretName, value: string | null): Promise<{ saved: true; restartNeeded: boolean }> {
    const before = this.options.live.secrets.githubToken;
    const result = this.options.live.saveSecret(name, value);
    if (name === "telegramBotToken") {
      // Disconnect also forgets the chat: the person can then pair another chat from the phone.
      if (value === null) this.options.live.update({ telegram: { allowedChatId: null, allowedUserId: null } });
      for (const listener of [...this.telegramTokenListeners]) await listener();
      return { saved: true, restartNeeded: false };
    }
    if (name !== "githubToken") return result;
    await this.options.githubTokenSaved(before);
    return result;
  }

  /**
   * Calls the listener when the person saves, changes or removes the Telegram bot token, so the
   * bot follows with no restart. Returns an unsubscribe.
   */
  onTelegramTokenChange(listener: () => Promise<void>): () => void {
    this.telegramTokenListeners.add(listener);
    return () => {
      this.telegramTokenListeners.delete(listener);
    };
  }

  /** The person's clock, week start, units and answer language, with the old About me fields while the hub has not moved them. */
  displayFormat(): StatusFormat {
    const { clock, weekStart, units, language } = formatSettingsOf(this.options.live.config, this.options.vaultPath);
    return { clock, weekStart, units, language };
  }

  /**
   * What each engine may do, and the person's own rules, for Settings. The engines read the
   * config folder of their own runs, which holds no token.
   */
  permissions(): PermissionsOverview {
    const context = {
      vaultFolder: this.options.vaultPath,
      environment: engineToolEnvironment(this.options.facts),
      outwardActionLevels: this.options.live.config.outwardActions,
    };
    return this.options.engines.flatMap((engine) =>
      engine.describePermissions === undefined ? [] : [{ engine: engine.name, ...engine.describePermissions(context) }],
    );
  }
}
