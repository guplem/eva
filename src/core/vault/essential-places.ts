import { EvaError } from "../../shared/errors.ts";
import { vaultPlacesPromptLine, type MissingVaultPlace, type VaultPlacesResult } from "../../shared/vault-places.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { vaultPlacesKey } from "../alerts/problem-keys.ts";
import { vaultPlacesProblem } from "../alerts/problem-rules.ts";
import { loadGitHubAccount } from "../instance/commit-identity.ts";
import type { HomePaths } from "../settings/home.ts";
import { readLifePlaces } from "../settings/life-places.ts";
import { createVaultPlaces, missingVaultPlaces, unnamedOwner } from "./vault-places.ts";
import { holdsFiles } from "./vault-presence.ts";
import { upgradeIsOpen } from "./vault-structure.ts";
import type { VaultUpkeep } from "./vault-upkeep.ts";

export interface EssentialPlacesOptions {
  readonly vaultPath: string | null;
  readonly paths: HomePaths;
  readonly vault: Pick<VaultUpkeep, "pull" | "save" | "exclusive">;
  /** True while an Assistant or specialist chat runs a turn. */
  readonly vaultTurnRunning: () => boolean;
  readonly alerts: AlertCenter;
}

/** The places that Eva needs in the vault (#1183): the check, its warning, and "Create them". */
export class EssentialPlaces {
  private readonly options: EssentialPlacesOptions;

  constructor(options: EssentialPlacesOptions) {
    this.options = options;
  }

  /**
   * The essential places that the vault lacks (#1183). Empty with no vault, or before its clone: the
   * folder is missing or empty. A folder without git is a vault too, and gets the same check.
   * Null while a vault upgrade is open: the upgrade moves places, so the check waits for its end.
   */
  missing(): MissingVaultPlace[] | null {
    const vaultPath = this.options.vaultPath;
    if (vaultPath === null || !holdsFiles(vaultPath)) return [];
    if (upgradeIsOpen(vaultPath)) return null;
    return missingVaultPlaces(vaultPath, readLifePlaces(vaultPath));
  }

  /** Warns while a place is missing, on every machine of the vault. The relay leaves it out. */
  notice(): void {
    const missing = this.missing();
    if (missing !== null) this.options.alerts.report(vaultPlacesKey, vaultPlacesProblem(missing));
  }

  /**
   * "Create them": writes each missing place, then saves through the vault sync. Any machine of the
   * vault can do it, so a phone fixes the vault with the hub offline. A running turn saves the files
   * at its end, as it saves the files that its agent writes: an Assistant chat runs this too.
   */
  async create(): Promise<VaultPlacesResult> {
    const { vaultPath, vault } = this.options;
    if (vaultPath === null || !holdsFiles(vaultPath))
      throw new EvaError("vault_not_found", "No vault is configured, or its folder is empty.");
    const refuseOnUpgrade = (): void => {
      // The upgrade branch must hold only the upgrade and the notes written meanwhile (#773).
      if (upgradeIsOpen(vaultPath))
        throw new EvaError(
          "vault_upgrade_refused",
          "A vault upgrade is open. Finish or drop it first: it may create these places itself.",
        );
    };
    refuseOnUpgrade();
    // The pull first: another computer may have created a place already.
    if (!this.options.vaultTurnRunning()) await vault.pull();
    const result = await vault.exclusive(() => {
      refuseOnUpgrade();
      // The name of the GitHub account, when Eva knows it, as the issue asks. The about-me skill fills the rest.
      const name = loadGitHubAccount(this.options.paths)?.name ?? unnamedOwner;
      return createVaultPlaces(vaultPath, readLifePlaces(vaultPath), name);
    });
    if (result.created.length > 0 && !this.options.vaultTurnRunning()) await vault.save();
    this.notice();
    return { ...result, missing: this.missing() ?? [] };
  }

  /** The line for a new Assistant chat while a place is missing, or null (#1183). */
  promptLine(): string | null {
    return vaultPlacesPromptLine(this.missing() ?? []);
  }
}
