import type { Logger } from "../../shared/logger.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { newSecretDefaultsNews, vaultSecretsProblems } from "../alerts/problem-rules.ts";
import { filesFreedBy } from "./encrypted-files.ts";
import { PlainHistoryWatch } from "./plain-history.ts";
import { SecretMatcher } from "./secret-files.ts";
import type { VaultEncryption } from "./vault-encryption.ts";
import type { VaultSecrets } from "./vault-secrets.ts";
import type { VaultUpkeep } from "./vault-upkeep.ts";

export interface SecretNoticesOptions {
  readonly vaultPath: string | null;
  /** The same object as in the vault sync and in the encryption: each `take` empties a list. Null with no vault. */
  readonly secrets: Pick<VaultSecrets, "takeNewDefaults" | "takeNewlyEncrypted"> | null;
  readonly encryption: Pick<VaultEncryption, "status" | "takeOldNames">;
  readonly vault: Pick<VaultUpkeep, "encryptSecrets" | "currentState" | "plainOnRemote">;
  /** This computer's state file of the notices about plain versions. */
  readonly statePath: string;
  readonly alerts: AlertCenter;
  readonly logger?: Logger;
}

/** What Eva tells the person about the secret files of the vault (#707, #1110), and their encryption at the start. */
export class SecretNotices {
  private readonly options: SecretNoticesOptions;
  /** The notices about files that Eva encrypted while the vault remote still holds them plain (#1110). */
  private readonly plainHistory: PlainHistoryWatch;

  constructor(options: SecretNoticesOptions) {
    this.options = options;
    this.plainHistory = new PlainHistoryWatch({
      statePath: options.statePath,
      plainOnRemote: (paths) => options.vault.plainOnRemote(paths),
      notice: (key, problem, send) => options.alerts.notice(key, problem, send),
    });
  }

  /** The problems of the vault's encryption, after each sync step (#707). */
  notice(): void {
    const { vaultPath, alerts } = this.options;
    if (vaultPath === null) return;
    const { hasKey, keyChanged } = this.options.encryption.status(null, null);
    const withheld = this.options.vault.currentState.withheldFiles;
    const problems = vaultSecretsProblems({ hasKey, keyChanged, withheld });
    for (const [key, problem] of Object.entries(problems)) alerts.report(key, problem);
    const added = this.options.secrets?.takeNewDefaults() ?? [];
    if (added.length > 0) {
      // The round that took the new defaults encrypted their files, so each one carries Eva's header now.
      const files = filesFreedBy(vaultPath, new SecretMatcher(added), new SecretMatcher([]));
      alerts.notify("vault_new_secret_defaults", "news", newSecretDefaultsNews(added, files));
    }
    this.checkPlainHistory();
  }

  /** Warns about each file that Eva encrypted while the vault remote still holds it plain (#1110). */
  checkPlainHistory(): void {
    const encrypted = this.options.secrets?.takeNewlyEncrypted() ?? [];
    this.plainHistory.consider(encrypted, this.options.encryption.takeOldNames()).catch((error: unknown) => {
      // The check never stops a sync: the person loses one warning, and the files stay encrypted.
      this.options.logger?.log("warn", "Eva could not check the vault history for plain versions.", {
        reason: String(error),
      });
    });
  }

  /**
   * Encrypts each plain secret file that a commit already holds, such as one that a new default of
   * this version matches, or one from before the password (#707). The next save commits them.
   */
  encryptAtStart(): void {
    void this.options.vault.encryptSecrets().then(
      () => this.notice(),
      (error: unknown) =>
        this.options.logger?.log("warn", "Eva could not encrypt the vault's secret files at start.", {
          reason: error instanceof Error ? error.message : String(error),
        }),
    );
  }

  /** The person read the notice about a plain version: it stays closed. False for a key that is not one of these notices. */
  read(key: string): boolean {
    return this.plainHistory.read(key);
  }

  /** Opens each unread notice about a plain version again, unsent: a restart lost them (#1110). */
  reopen(): void {
    this.plainHistory.reopen();
  }
}
