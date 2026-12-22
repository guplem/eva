import { existsSync } from "node:fs";
import { EvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { vaultStructureKey } from "../alerts/problem-keys.ts";
import {
  newestStructureVersion,
  pendingSummary,
  readStructureNotices,
  readVaultStructure,
  structurePromptLine,
  structureWarning,
  writeStructureNotices,
} from "./vault-structure.ts";
import type { UpgradeAction, VaultUpgrade } from "./vault-upgrade.ts";

/** The Vault structure card (#773). */
export interface VaultStructureView {
  /** The version that the vault follows: 2 when it has no record. */
  readonly current: number;
  /** The newest version that this Eva knows. */
  readonly available: number;
  /** What the newer versions change, in one or two sentences each. Empty when the vault is up to date. */
  readonly summary: string;
  /** False on a satellite: only the hub upgrades the vault. */
  readonly canUpgrade: boolean;
}

export interface StructureUpgradesOptions {
  /** The steps of an upgrade. Null with no vault. */
  readonly upgrade: Pick<VaultUpgrade, "run"> | null;
  readonly vaultPath: string | null;
  /** This machine's file of the notices: which version Eva announced, and which one the person read. */
  readonly stateFile: string;
  /** Read at each call: only the hub upgrades the vault. */
  readonly isHub: () => boolean;
  readonly alerts: AlertCenter;
  readonly logger?: Logger;
  /** Shows the state of the vault sync again. It runs first after each step of an upgrade. */
  readonly reportSyncState: () => void;
  /** Checks the places of the vault again. It runs last after each step of an upgrade. */
  readonly noticePlaces: () => void;
}

/** The structure version of the vault (#773): its upgrades, and the warning and the prompt line about a newer one. */
export class StructureUpgrades {
  private readonly options: StructureUpgradesOptions;

  constructor(options: StructureUpgradesOptions) {
    this.options = options;
  }

  /**
   * The vault's structure version, the newest one that this Eva knows, and what the newer ones
   * change (#773). Null when no vault is configured.
   */
  view(): VaultStructureView | null {
    const vaultPath = this.options.vaultPath;
    if (vaultPath === null || !existsSync(vaultPath)) return null;
    const current = readVaultStructure(vaultPath);
    return {
      current,
      available: newestStructureVersion,
      summary: pendingSummary(current),
      canUpgrade: this.options.isHub(),
    };
  }

  /** Runs one step of a vault upgrade for the `vault-upgrade` skill, and returns its report (#773). */
  async run(action: UpgradeAction): Promise<string> {
    if (this.options.upgrade === null) throw new EvaError("vault_not_found", "No vault is configured.");
    try {
      return await this.options.upgrade.run(action);
    } finally {
      // The status and the sync alert follow the branch at once: paused, or syncing again.
      this.options.reportSyncState();
      // A finish clears the warning, and an undo brings it back (#801).
      this.report();
      this.options.noticePlaces();
    }
  }

  /**
   * Warns the hub while a newer vault structure exists, until the person reads the warning of that
   * version or the vault reaches it (#801). The phone hears it once for each version: the hub's
   * state file keeps the version, so a restart opens the warning again unsent (#773).
   */
  report(): void {
    const view = this.view();
    const path = this.options.stateFile;
    const notices = readStructureNotices(path);
    if (view === null || !this.options.isHub() || view.available <= view.current || notices.read >= view.available) {
      this.options.alerts.dismiss(vaultStructureKey);
      return;
    }
    let send = notices.announced < view.available;
    if (send) {
      try {
        writeStructureNotices(path, { ...notices, announced: view.available });
      } catch (error) {
        // A phone alert at each start is worse than none: the center still shows the warning, unsent.
        this.options.logger?.log("warn", "Eva could not record the vault structure notice.", { reason: String(error) });
        send = false;
      }
    }
    const problem = {
      level: "warn" as const,
      message: structureWarning(view.available, view.current),
      resolvedMessage: "",
    };
    this.options.alerts.notice(vaultStructureKey, problem, send);
  }

  /** The person read the warning: it goes, and stays gone for this version, as the issue asks (#801). */
  markRead(): boolean {
    const view = this.view();
    if (view === null || !this.options.alerts.problemDetails().some((problem) => problem.key === vaultStructureKey))
      return false;
    const path = this.options.stateFile;
    try {
      writeStructureNotices(path, { ...readStructureNotices(path), read: view.available });
    } catch (error) {
      this.options.logger?.log("warn", "Eva could not record that the vault structure warning is read.", {
        reason: String(error),
      });
    }
    // The hide marks the warning's entries as read; the dismiss closes it.
    this.options.alerts.hide(vaultStructureKey);
    this.options.alerts.dismiss(vaultStructureKey);
    return true;
  }

  /**
   * The line for the first new Assistant chat on the hub after the alert, once. Null for every other chat:
   * the Settings card keeps offering the upgrade (#773).
   */
  takePromptLine(): string | null {
    const view = this.view();
    if (view === null || !this.options.isHub() || view.available <= view.current) return null;
    const path = this.options.stateFile;
    const notices = readStructureNotices(path);
    if (notices.announced < view.available || notices.prompted >= notices.announced) return null;
    try {
      writeStructureNotices(path, { ...notices, prompted: notices.announced });
    } catch {
      return null;
    }
    return structurePromptLine(view.available, view.current);
  }
}
